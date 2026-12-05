/* The slice of the tag index that file operations mutate. FileOperations
 * depends on this contract, not on the tagsService singleton, so a different
 * tag store can be swapped in and copy/move/delete/rename can be tested with a
 * recording mock. Both calls cover the path itself and everything beneath it. */
export interface TagsMutator {
  /* The file or folder at `oldUri` now lives at `newUri`. */
  rekeyFile(oldUri: string, newUri: string): void
  /* The file or folder at `uri` is gone. */
  deleteFile(uri: string): void
}
