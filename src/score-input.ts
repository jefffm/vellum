import type { Message } from "@mariozechner/pi-ai";
import type { AgentMessage, AgentTool } from "@mariozechner/pi-agent-core";
import type { MessageEditor } from "@mariozechner/pi-web-ui";

// The server authorizes the user's intent separately from any score data.
// Keep the original attachment in the local transcript for withScoreSources.
export function scoreMessagesForModel(messages: AgentMessage[]): Message[] {
  const result: Message[] = [];
  for (const message of messages) {
    if (message.role === "user-with-attachments") {
      const { content, timestamp } = message;
      result.push({ role: "user", content, timestamp });
    } else if (
      message.role === "user" ||
      message.role === "assistant" ||
      message.role === "toolResult"
    ) {
      result.push(message);
    }
  }
  return result;
}

// Pi accepts .xml but treats an unrecognized MIME type on .musicxml or .ly as binary.
// Normalize those files before its usual size checks and attachment handling.
export function installScorePicker(editor: MessageEditor): void {
  editor.acceptedTypes += ",.musicxml,.ly";

  function asText(files: FileList | null): FileList | undefined {
    const input = Array.from(files ?? []);
    const needsText = (file: File) =>
      /\.(musicxml|ly)$/i.test(file.name) && !file.type.startsWith("text/");
    if (!input.some(needsText)) return;
    const transfer = new DataTransfer();
    for (const file of input) {
      transfer.items.add(
        needsText(file) ? new File([file], file.name, { type: "text/plain" }) : file
      );
    }
    return transfer.files;
  }

  editor.addEventListener(
    "change",
    (event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.type !== "file") return;
      const files = asText(input.files);
      if (files) input.files = files;
    },
    true
  );

  editor.addEventListener(
    "drop",
    (event) => {
      const files = asText(event.dataTransfer?.files ?? null);
      const input = editor.querySelector<HTMLInputElement>('input[type="file"]');
      if (!files || !input) return;
      event.preventDefault();
      event.stopPropagation();
      editor.isDragging = false;
      input.files = files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    true
  );
}

// Use the transcript as the source of truth. A second tab, a failed engraving or
// two concurrent alternatives must never silently supply a different source.
export function withScoreSources(tool: AgentTool, messages: () => AgentMessage[]): AgentTool {
  if (!["analyze", "lint", "compile"].includes(tool.name)) return tool;
  return {
    ...tool,
    prepareArguments(args) {
      if (
        !args ||
        typeof args !== "object" ||
        !("source" in args) ||
        typeof args.source !== "string"
      )
        return args;
      const source = args.source;
      if (tool.name === "compile" && source.startsWith("engrave:")) {
        const id = source.slice("engrave:".length);
        const result = messages().find(
          (m) => m.role === "toolResult" && m.toolName === "engrave" && m.toolCallId === id
        );
        const details =
          result?.role === "toolResult" && !result.isError ? result.details : undefined;
        if (
          !details ||
          typeof details !== "object" ||
          !("source" in details) ||
          typeof details.source !== "string"
        ) {
          throw new Error(
            "Engraving unavailable. Use the exact source reference returned by engrave."
          );
        }
        return { ...args, source: details.source };
      }
      if (tool.name !== "compile" && source.startsWith("attachment:")) {
        const name = source.slice("attachment:".length);
        for (const message of [...messages()].reverse()) {
          if (message.role !== "user-with-attachments") continue;
          const files = message.attachments?.filter((file) => file.fileName === name);
          if (!files?.length) continue;
          if (files.length > 1)
            throw new Error("Multiple attachments with this name. Use distinct filenames.");
          if (files[0].extractedText) return { ...args, source: files[0].extractedText };
          break;
        }
        throw new Error("MusicXML attachment unavailable. Use the exact uploaded filename.");
      }
      return args;
    },
  };
}
