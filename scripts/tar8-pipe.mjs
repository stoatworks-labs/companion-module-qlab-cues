// Loaded before companion-module-build by `npm run package`.
//
// package.json overrides tar to 8.x, because every 7.x release carries open
// advisories. @companion-module/tools 3.2.1 was written for tar 7, where
// tar.create() returns a Node stream, and it calls .pipe() on the result. In
// tar 8 create() returns a web ReadableStream, which has no .pipe(), so the
// build stops at "Writing compressed package output". This gives a web stream
// the .pipe() the build tool expects.
//
// Delete this file, and the --import in the package script, once the tools
// package supports tar 8 itself.
import { Readable } from "node:stream";

if (typeof ReadableStream.prototype.pipe !== "function") {
  ReadableStream.prototype.pipe = function (destination, options) {
    return Readable.fromWeb(this).pipe(destination, options);
  };
}
