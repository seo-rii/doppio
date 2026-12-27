# Mapped files and directory handles

Doppio keeps mapped regions in each VM's native heap. A mapped buffer
retains the open file description independently of the channel. Renaming
or unlinking a file keeps existing views attached to the original file.
Opening a new file at the old path does not redirect those views.

## Visibility and lifetime

- Shared reads fetch the current bytes from the retained descriptor.
  Shared stores update just the changed range immediately. This applies to
  scalar and bulk direct-buffer access, slices and channel transfers.
  `force` synchronizes the descriptor without replaying stale heap bytes.
- Read-only views observe changes without permitting stores. Private views
  take a copy of each 4096-byte page on its first write. Untouched pages
  keep following the file. Private writes never reach the descriptor.
- A channel truncation discards private pages removed by the resize.
  Mapped writes cannot extend the file through a truncated tail. Doppio
  reports `InternalError` for an access to a page wholly beyond EOF. The
  comparison probe only accesses removed pages after the file regrows.
- A pending channel read into a mapping stages its bytes and checks the
  destination's identity at completion. Reusing the fd and heap address
  cannot redirect a late completion into another mapping. Explicit cleanup
  and VM shutdown release the mapping's descriptor retention.

[MappedFiles.ts](../src/MappedFiles.ts) uses synchronous positional I/O
for guest memory accesses. This can block the host event loop on large
ranges or slow storage. It provides no kernel memory mapping, cross-process
locking, or guarantee of detecting a truncate and regrow performed entirely
outside the VM. In Chromium the [InMemory adapter](../build-shims/browserfs-links.cjs)
tracks open inodes and shares changes across handles. The backing store
remains in memory.

## SecureDirectoryStream

On Linux Node, [directory handles](../src/DirectoryHandles.ts) use
`/proc/self/fd` and require host `O_DIRECTORY` and `O_NOFOLLOW`.
The retained Unix provider keeps an independent directory descriptor.
Relative operations resolve from this descriptor after the original name
has changed. The kernel applies `O_NOFOLLOW` on open. The stream supports
relative reads and creates, child directory streams, basic attribute
queries, moves and deletions. It snapshots entry names at open.

The ordinary Java rules for absolute paths, parent components and
symbolic links still apply. A directory handle is not a sandbox.
Chromium supports ordinary directory iteration but does not expose
`SecureDirectoryStream`.

## Reproduce

From a prepared release CLI and web build with the pinned JDKs and
Chromium installed, run

```sh
node ci/file_coherence.mjs
node --test ci/browserfs_links_test.cjs
node --no-deprecation ci/mapped_buffer_fd_lifetime_test.cjs
node --no-deprecation --test ci/mapped_buffer_reuse_test.cjs ci/mapped_resource_test.mjs
```

[MappedViews](../ci/library_probes/MappedViews.java) uses two writable
channels and a read-only channel, overlapping mappings, a second guest
thread, scatter/gather I/O and explicit cleanup. [DirectoryAnchor](../ci/library_probes/DirectoryAnchor.java)
renames an open directory and creates an unrelated replacement at its old
path before testing descriptor-relative operations.

The Java 21 and 25 matrix expects six matching mapping runs and four
matching secure-directory runs. The other two rows explicitly report
`unsupported` after checking Chromium's ordinary iteration. The runner
writes the commands, output and verdicts to
`build/file-coherence-*/results.json`.
