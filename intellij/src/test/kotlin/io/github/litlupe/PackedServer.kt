package io.github.litlupe

import java.nio.file.Path
import kotlin.io.path.writeText

/** Exercise the same package lookup as the IDE on the real npm and pnpm layouts. */
fun main(args: Array<String>) {
    val root = Path.of(args.single()).toRealPath()
    val server = checkNotNull(discover(root, root)) { "No LitLupe declaration at $root" }
    check(server.root == root)
    root.resolve("resolved-server.txt").writeText(server.script.toString())
}
