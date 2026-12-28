import type {ParsedPath,FormatInputPathObject} from "node:path"

type Release={name:ParsedPath["name"];tracks:readonly [string,string];manifest:FormatInputPathObject}
// Keep the manifest path components separate until publishing.
export const release={name:"engineering",tracks:["stable","preview"],manifest:{name:"engineering",ext:".json"}} as const satisfies Release
