import * as Dialog from "@radix-ui/react-dialog";
import { ArrowDown, ArrowUp, ExternalLink, GitMerge, X } from "lucide-react";
import type { ReactNode } from "react";

type Props = {
  number: number;
  githubUrl: string;
  position?: string;
  onClose: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  children: ReactNode;
};

const control =
  "rounded-md p-2 text-gray-300 hover:bg-white/10 hover:text-white disabled:opacity-30 focus-visible:outline-blue-400";

export function ChangeDrawer({
  number,
  githubUrl,
  position,
  onClose,
  onPrevious,
  onNext,
  children,
}: Props) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-black/55" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-[81] flex w-full max-w-[620px] flex-col border-l border-white/10 bg-gray-900 shadow-2xl outline-none motion-safe:animate-in motion-safe:slide-in-from-right motion-safe:duration-200"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document.getElementById(`change-${number}`)?.focus({ preventScroll: true });
          }}
          onKeyDown={(event) => {
            if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
            const move =
              event.key === "ArrowUp" ? onPrevious : event.key === "ArrowDown" ? onNext : null;
            if (move) {
              event.preventDefault();
              move();
            }
          }}
        >
          <div className="flex shrink-0 items-center gap-1 border-b border-white/10 px-3 py-3 sm:px-5">
            <Dialog.Title
              className="mr-auto flex items-center gap-2 text-sm font-medium text-white"
              aria-live="polite"
            >
              <GitMerge className="size-4 text-violet-400" />
              <span className="sr-only">Pull request </span>#{number}
            </Dialog.Title>
            {position && (
              <span className="hidden px-2 text-xs tabular-nums text-gray-400 sm:inline">
                {position}
              </span>
            )}
            <button
              className={control}
              type="button"
              disabled={!onPrevious}
              onClick={onPrevious}
              aria-label="Previous pull request"
              title="Previous pull request (↑)"
            >
              <ArrowUp className="size-4" />
            </button>
            <button
              className={control}
              type="button"
              disabled={!onNext}
              onClick={onNext}
              aria-label="Next pull request"
              title="Next pull request (↓)"
            >
              <ArrowDown className="size-4" />
            </button>
            <a
              className={control}
              href={githubUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Open on GitHub"
              title="Open on GitHub"
            >
              <ExternalLink className="size-4" />
            </a>
            <Dialog.Close className={control} aria-label="Close pull request">
              <X className="size-5" />
            </Dialog.Close>
          </div>
          <div
            key={number}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6"
          >
            {children}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
