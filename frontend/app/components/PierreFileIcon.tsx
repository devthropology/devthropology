import {
  createFileTreeIconResolver,
  FILE_TREE_TAG_NAME,
  getBuiltInSpriteSheet,
} from "@pierre/trees";
import { useLayoutEffect, useRef } from "react";

const resolver = createFileTreeIconResolver();
let sprite: DocumentFragment | undefined;

export function PierreFileIcon({ path }: { path: string }) {
  const ref = useRef<SVGSVGElement>(null);

  useLayoutEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    // The tree's sprite lives in its shadow root, so a document-level <use> can't reference it.
    if (!sprite) {
      const template = document.createElement("template");
      template.innerHTML = getBuiltInSpriteSheet("complete");
      sprite = template.content;
    }
    const { name, token } = resolver.resolveIcon("file-tree-icon-file", path);
    const symbol = sprite.getElementById(name);
    if (symbol)
      svg.replaceChildren(...Array.from(symbol.children, (child) => child.cloneNode(true)));

    // Read the palette from the host, not a virtualized row that may have scrolled away.
    const tree = document.querySelector(FILE_TREE_TAG_NAME);
    if (tree)
      svg.style.color = getComputedStyle(tree).getPropertyValue(`--trees-file-icon-color-${token}`);
  }, [path]);

  return (
    <svg
      ref={ref}
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="size-5 shrink-0 text-gray-400 [color-scheme:dark]"
    />
  );
}
