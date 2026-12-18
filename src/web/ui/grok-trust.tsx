import { useEffect, useRef, useState } from "react";
import { Check, Copy, FolderLock } from "lucide-react";
import { Button } from "./button";

export type TrustPrompt = {
  folder: string;
  retry: () => Promise<void>;
};

export function GrokTrustDialog({
  folder,
  retry,
  dismiss,
}: TrustPrompt & { dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState("");
  const command = "cd -- '" + folder.replaceAll("'", "'\\''") + "' && grok";
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied("已复制");
    } catch {
      setCopied("请手动复制");
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="trust-title"
      className="m-auto w-[min(92%,30rem)] rounded-2xl border border-line bg-surface p-5 text-ink shadow-xl backdrop:bg-black/40 sm:p-6"
      onCancel={dismiss}
    >
      <h2
        id="trust-title"
        className="flex items-center gap-2 text-lg font-semibold"
      >
        <FolderLock size={20} className="text-brand" />
        Grok Build 需要确认目录信任
      </h2>
      <p className="mt-3 text-sm leading-6 text-subtle">
        翻译沙箱无法保存信任设置。请在本机终端运行以下命令，核对目录后在 Grok
        中手动确认信任。
      </p>
      <div className="my-3 flex items-start gap-2 rounded-lg bg-(--muted) p-3">
        <code className="min-w-0 flex-1 select-all whitespace-pre-wrap wrap-anywhere text-sm">
          {command}
        </code>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-1"
          onClick={copy}
          aria-label="复制命令"
        >
          {copied === "已复制" ? <Check size={15} /> : <Copy size={15} />}
          <span aria-live="polite">{copied || "复制"}</span>
        </Button>
      </div>
      <p className="text-sm leading-6 text-subtle">
        确认后退出
        Grok，再回到这里重新检查。若不信任此目录，请取消并选择其他工具。
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="outline" onClick={dismiss}>
          取消
        </Button>
        <Button
          onClick={() => {
            dismiss();
            void retry();
          }}
        >
          重新检查并继续
        </Button>
      </div>
    </dialog>
  );
}
