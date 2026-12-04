// The path tracer can unwrap UVs with xatlas; Relay never asks it to.
export default function XAtlas() { throw new Error("UV unwrapping is not included."); }
