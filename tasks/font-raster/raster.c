/* Freestanding interface to FreeType. No paths, descriptors or host calls. */
#include <ft2build.h>
#include FT_FREETYPE_H
#include FT_LCD_FILTER_H
#include FT_OUTLINE_H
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

int *glyph(int code, int size, int mode, int fractional,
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
