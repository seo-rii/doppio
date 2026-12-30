/* Freestanding interface to FreeType. No paths, descriptors or host calls. */
#include <ft2build.h>
#include FT_FREETYPE_H
#include FT_LCD_FILTER_H
#include FT_OUTLINE_H
#include FT_BBOX_H
#include FT_MODULE_H
#include FT_GLYPH_H
#include <stdlib.h>

static FT_Library library;
static FT_Face face;
static unsigned char *bytes;
static int length;
static int result[9];

unsigned char *font_buffer(int size) {
    if (face) {
        FT_Done_Face(face);
        face = NULL;
    }
    free(bytes);
    bytes = NULL;
    if (size <= 0 || size > 16 * 1024 * 1024) return NULL;
    length = size;
    bytes = malloc(size);
    return bytes;
}

int font_open(int index) {
    if (!library && FT_Init_FreeType(&library)) return 0;
    /* The Java2D reference scaler selects the classic TrueType interpreter. */
    unsigned int version = 35;
    if (FT_Property_Set(library, "truetype", "interpreter-version", &version)) return 0;
    FT_Library_SetLcdFilter(library, FT_LCD_FILTER_DEFAULT);
    if (!bytes || face || index < 0) return 0;
    return FT_New_Memory_Face(library, bytes, length, index, &face) == 0;
}

static FT_GlyphSlot load(int code, int size, int mode, int fractional,
           int xx, int xy, int yx, int yy, int italic, int bold) {
    if (!face || size <= 0 || size > 1024 * 64 || code < 0 || code >= face->num_glyphs) return NULL;
    FT_Matrix matrix = {xx, xy, yx, yy};
    if (italic) {
        FT_Matrix shear = {65536, 0x366A, 0, 65536};
        FT_Matrix_Multiply(&matrix, &shear);
        matrix = shear;
    }
    FT_Int32 flags = FT_LOAD_NO_BITMAP | (mode << 16);
    if (mode == FT_RENDER_MODE_NORMAL && fractional) flags |= FT_LOAD_NO_HINTING;
    if (FT_Set_Char_Size(face, 0, size, 72, 72)) return NULL;
    FT_Set_Transform(face, &matrix, NULL);
    if (FT_Load_Glyph(face, code, flags)) return NULL;
    FT_GlyphSlot slot = face->glyph;
    if (bold && slot->format == FT_GLYPH_FORMAT_OUTLINE && slot->metrics.width && slot->metrics.height) {
        FT_Pos strength = FT_MulFix(face->units_per_EM, face->size->metrics.y_scale) / 32;
        if (FT_Outline_Embolden(&slot->outline, strength)) return NULL;
        if (slot->linearHoriAdvance) {
            slot->linearHoriAdvance += strength * 1024;
            if (slot->advance.x) slot->advance.x += FT_MulFix(strength, matrix.xx);
            if (slot->advance.y) slot->advance.y += FT_MulFix(strength, matrix.yx);
        }
    }
    return slot;
}

int *glyph(int code, int size, int mode, int fractional,
           int xx, int xy, int yx, int yy, int italic, int bold) {
    FT_GlyphSlot slot = load(code, size, mode, fractional, xx, xy, yx, yy, italic, bold);
    if (!slot) return NULL;
    if (FT_Render_Glyph(slot, (FT_Render_Mode)mode)) return NULL;
    FT_Bitmap *bitmap = &slot->bitmap;
    result[0] = slot->bitmap_left;
    result[1] = -slot->bitmap_top;
    result[2] = bitmap->width;
    result[3] = bitmap->rows;
    result[4] = bitmap->pitch;
    result[5] = bitmap->pixel_mode;
    result[6] = (int)bitmap->buffer;
    /* Fractional metrics use the unhinted 16.16 width before the matrix.
       Otherwise retain both transformed advances on the 26.6 grid. */
    result[7] = fractional ? slot->linearHoriAdvance : slot->advance.x;
    result[8] = slot->advance.y;
    return result;
}

/* Pack path segments into 32-bit words. The first six words hold the
   length, winding rule and tight bounds. Points remain in FreeType's 26.6 format. */
static int *path;
static int capacity;
static int append(int type, const FT_Vector *a, const FT_Vector *b, const FT_Vector *c) {
    int at = path[0];
    if (at + 7 > capacity) return 1;
    path[at++] = type;
    path[at++] = a->x;
    path[at++] = a->y;
    if (b) {
        path[at++] = b->x;
        path[at++] = b->y;
    }
    if (c) {
        path[at++] = c->x;
        path[at++] = c->y;
    }
    path[0] = at;
    return 0;
}

static int move_to(const FT_Vector *to, void *unused) {
    return append(0, to, NULL, NULL);
}

static int line_to(const FT_Vector *to, void *unused) {
    return append(1, to, NULL, NULL);
}

static int conic_to(const FT_Vector *control, const FT_Vector *to, void *unused) {
    return append(2, control, to, NULL);
}

static int cubic_to(const FT_Vector *a, const FT_Vector *b, const FT_Vector *to, void *unused) {
    return append(3, a, b, to);
}

int *outline(int code, int size, int xx, int xy, int yx, int yy, int italic, int bold) {
    static const FT_Outline_Funcs funcs = {move_to, line_to, conic_to, cubic_to, 0, 0};
    FT_GlyphSlot slot = load(code, size, FT_RENDER_MODE_NORMAL, 1, xx, xy, yx, yy, italic, bold);
    if (!slot || slot->format != FT_GLYPH_FORMAT_OUTLINE) return NULL;
    /* At most one operation per point plus a closing segment per contour. */
    int count = 6 + 7 * (slot->outline.n_points + slot->outline.n_contours);
    if (count < 6 || count > 1024 * 1024) return NULL;
    if (count > capacity) {
        int *larger = realloc(path, count * sizeof(int));
        if (!larger) return NULL;
        path = larger;
        capacity = count;
    }
    path[0] = 6;
    path[1] = (slot->outline.flags & FT_OUTLINE_EVEN_ODD_FILL) ? 0 : 1;
    FT_BBox box;
    if (slot->outline.n_points && !FT_Outline_Get_BBox(&slot->outline, &box)
            && box.xMin < box.xMax && box.yMin < box.yMax) {
        path[2] = box.xMin;
        path[3] = box.yMax;
        path[4] = box.xMax;
        path[5] = box.yMin;
    } else {
        path[2] = path[3] = path[4] = path[5] = 0;
    }
    if (FT_Outline_Decompose(&slot->outline, &funcs, NULL)) return NULL;
    return path;
}
