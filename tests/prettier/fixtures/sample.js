import {sep,basename} from "node:path"
export const describePath=value=>({name:basename(value), separator:sep, label:`path
  label`})
