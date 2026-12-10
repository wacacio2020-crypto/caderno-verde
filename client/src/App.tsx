import {
useCallback,
useEffect,
useMemo,
useRef,
useState,
type ClipboardEvent,
type DragEvent,
type FormEvent,
type KeyboardEvent,
type MouseEvent,
type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fileToBase64, setFailureNoticeText } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
Bell,
Bold,
BookOpen,
CalendarDays,
Check,
ChevronDown,
ChevronLeft,
Code,
Copy,
Download,
Eraser,
FileText,
FolderPlus,
Heading1,
Heading2,
Highlighter,
Home,
ImagePlus,
Inbox,
Italic,
LayoutGrid,
LayoutList,
Link2,
List,
ListChecks,
ListOrdered,
Menu,
Minus,
MoreHorizontal,
NotebookPen,
Paperclip,
Pencil,
Pin,
Plus,
Quote,
Redo2,
RotateCcw,
Search,
Star,
Strikethrough,
Tag,
Trash2,
Underline,
Undo2,
X,
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

setFailureNoticeText(() => "Algo não foi salvo. Verifique sua conexão e tente de novo.");

type State = ApiResponse<typeof api, "getState">;
type NoteSummary = State["notes"][number];
type Notebook = State["notebooks"][number];
type NoteDetail = NonNullable<ApiResponse<typeof api, "getNote">["note"]>;
type Attachment = NoteDetail["attachments"][number];

type Filter =
  | { kind: "home" }
  | { kind: "all" }
  | { kind: "inbox" }
  | { kind: "favorites" }
  | { kind: "reminders" }
  | { kind: "trash" }
  | { kind: "notebook"; id: number; name: string }
  | { kind: "tag"; name: string };

type SortMode = "updated" | "created" | "title";

const NOTEBOOK_COLORS = ["#00a82d", "#2563eb", "#7c3aed", "#db2777", "#d97706", "#0891b2", "#dc2626", "#4d7c0f"];

const TEMPLATES: { id: string; label: string; description: string; title: string; html: string; text: string }[] = [
  {
    id: "blank",
    label: "Nota em branco",
    description: "Comece do zero",
    title: "",
    html: "",
    text: "",
  },
  {
    id: "checklist",
    label: "Lista de tarefas",
    description: "Itens para marcar",
    title: "Lista de tarefas",
    html: '<ul class="checklist"><li><input type="checkbox"><span>Primeira tarefa</span></li><li><input type="checkbox"><span>Segunda tarefa</span></li><li><input type="checkbox"><span>Terceira tarefa</span></li></ul>',
    text: "Primeira tarefa Segunda tarefa Terceira tarefa",
  },
  {
    id: "meeting",
    label: "Reunião",
    description: "Pauta, decisões e próximos passos",
    title: "Reunião",
    html: "<h2>Pauta</h2><ul><li></li></ul><h2>Decisões</h2><ul><li></li></ul><h2>Próximos passos</h2><ul class=\"checklist\"><li><input type=\"checkbox\"><span></span></li></ul>",
    text: "Pauta Decisões Próximos passos",
  },
  {
    id: "journal",
    label: "Diário",
    description: "Registro do dia",
    title: "",
    html: "<h2>Como foi o dia</h2><p></p><h2>Gratidão</h2><ul><li></li></ul><h2>Amanhã</h2><ul><li></li></ul>",
    text: "Como foi o dia Gratidão Amanhã",
  },
  {
    id: "project",
    label: "Projeto",
    description: "Objetivo, etapas e referências",
    title: "Novo projeto",
    html: "<h2>Objetivo</h2><p></p><h2>Etapas</h2><ol><li></li></ol><h2>Referências</h2><ul><li></li></ul>",
    text: "Objetivo Etapas Referências",
  },
];

function normalize(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

const dateFmt = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const timeFmt = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });

function relativeDate(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return `Hoje, ${timeFmt.format(date)}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `Ontem, ${timeFmt.format(date)}`;
  if (date.getFullYear() === now.getFullYear()) {
    return new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short" }).format(date);
  }
  return dateFmt.format(date);
}

function snippetFor(note: NoteSummary, query: string): string {
  const text = note.contentText.replace(/\s+/g, " ").trim();
  if (!text) return "Sem conteúdo ainda";
  const q = normalize(query.trim());
  if (q) {
    const idx = normalize(text).indexOf(q);
    if (idx > 40) return `…${text.slice(idx - 40, idx + 140)}`;
  }
  return text.slice(0, 180);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function filterKey(filter: Filter): string {
  return filter.kind === "notebook" ? `notebook-${filter.id}` : filter.kind === "tag" ? `tag-${filter.name}` : filter.kind;
}

function filterTitle(filter: Filter): string {
  switch (filter.kind) {
    case "home": return "Início";
    case "all": return "Todas as notas";
    case "inbox": return "Caixa de entrada";
    case "favorites": return "Favoritos";
    case "reminders": return "Lembretes";
    case "trash": return "Lixeira";
    case "notebook": return filter.name;
    case "tag": return `#${filter.name}`;
  }
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fade-in max-h-[92dvh] w-full overflow-y-auto rounded-t-2xl bg-[var(--surface-2)] p-5 pb-safe shadow-2xl sm:max-w-md sm:rounded-2xl sm:pb-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-[var(--text)]">{title}</h2>
          <button type="button" aria-label="Fechar" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--bg)]">
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

type ConfirmState = {
  title: string;
  body: string;
  actionLabel: string;
  danger?: boolean;
  onConfirm: () => void;
};

function ToolbarButton({
  label,
  onClick,
  children,
  active,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`flex h-9 w-9 flex-none items-center justify-center rounded-lg text-[var(--dim)] transition hover:bg-[var(--bg)] hover:text-[var(--text)] ${active ? "bg-[var(--bg)] text-[var(--accent-dark)]" : ""}`}
    >
      {children}
    </button>
  );
}

function Editor({
  noteId,
  notebooks,
  allTags,
  onBack,
  onToast,
  onRequestTrash,
  onRequestDeleteForever,
  onDuplicated,
}: {
  noteId: number;
  notebooks: Notebook[];
  allTags: string[];
  onBack: () => void;
  onToast: (message: string) => void;
  onRequestTrash: (note: NoteSummary | { id: number; title: string }) => void;
  onRequestDeleteForever: (note: { id: number; title: string }) => void;
  onDuplicated: (id: number) => void;
}) {
  const queryClient = useQueryClient();
  const noteQuery = useQuery({
    queryKey: ["note", noteId],
    queryFn: () => api.getNote({ id: noteId }),
  });
  const note = noteQuery.data?.note ?? null;

  const [title, setTitle] = useState("");
  const [notebookId, setNotebookId] = useState<number | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [isFavorite, setIsFavorite] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [reminderAt, setReminderAt] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [wordCount, setWordCount] = useState(0);
  const [showLink, setShowLink] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [showReminder, setShowReminder] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [confirmDeleteAtt, setConfirmDeleteAtt] = useState<number | null>(null);

  const editorRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const initializedFor = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleRef = useRef("");
  const noteIdRef = useRef(noteId);
  noteIdRef.current = noteId;

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["state"] });
  }, [queryClient]);

  const updateMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.updateNote>[0]) => api.updateNote(args),
    onSuccess: () => {
      setSaveStatus((prev) => (prev === "saving" ? "saved" : prev));
      setSavedAt(new Date());
    },
    onError: () => {
      setSaveStatus("error");
      onToast("Não foi possível salvar a nota. Tente de novo.");
    },
    onSettled: invalidate,
  });
  const updateRef = useRef(updateMutation.mutate);
  updateRef.current = updateMutation.mutate;

  const saveContent = useCallback(() => {
    const el = editorRef.current;
    if (!el || initializedFor.current !== noteIdRef.current) return;
    dirtyRef.current = false;
    setSaveStatus("saving");
    updateRef.current(
      {
        id: noteIdRef.current,
        title: titleRef.current,
        contentHtml: el.innerHTML,
        contentText: el.innerText.replace(/ /g, " "),
      },
      {
        onSuccess: () => {
          setSaveStatus("saved");
          setSavedAt(new Date());
        },
      },
    );
  }, []);

  const scheduleSave = useCallback(() => {
    dirtyRef.current = true;
    setSaveStatus("idle");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(saveContent, 700);
  }, [saveContent]);

  // Initialize local editor state once per note; refetches must not clobber typing.
  useEffect(() => {
    if (!note || initializedFor.current === note.id) return;
    initializedFor.current = note.id;
    dirtyRef.current = false;
    setTitle(note.title);
    titleRef.current = note.title;
    setNotebookId(note.notebookId);
    setTags(note.tags);
    setIsFavorite(note.isFavorite);
    setIsPinned(note.isPinned);
    setReminderAt(note.reminderAt);
    setSaveStatus("idle");
    setSavedAt(null);
    setShowLink(false);
    setShowReminder(false);
    setShowMenu(false);
    if (editorRef.current) {
      editorRef.current.innerHTML = note.contentHtml;
      setWordCount(note.contentText.trim() ? note.contentText.trim().split(/\s+/).length : 0);
    }
  }, [note]);

  // Flush pending edits when leaving the note.
  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (dirtyRef.current && editorRef.current && initializedFor.current === noteIdRef.current) {
        void api
          .updateNote({
            id: noteIdRef.current,
            title: titleRef.current,
            contentHtml: editorRef.current.innerHTML,
            contentText: editorRef.current.innerText,
          })
          .catch(() => undefined);
      }
    };
  }, [noteId]);

  const duplicateMutation = useMutation({
    mutationFn: () => api.duplicateNote({ id: noteId }),
    onSuccess: (data) => {
      invalidate();
      onToast("Nota duplicada.");
      onDuplicated(data.id);
    },
    onError: () => onToast("Não foi possível duplicar a nota."),
  });

  const restoreMutation = useMutation({
    mutationFn: () => api.restoreNote({ id: noteId }),
    onSuccess: () => {
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ["note", noteId] });
      onToast("Nota restaurada da lixeira.");
    },
    onError: () => onToast("Não foi possível restaurar a nota."),
  });

  const deleteAttMutation = useMutation({
    mutationFn: (id: number) => api.deleteAttachment({ id }),
    onSuccess: () => {
      setConfirmDeleteAtt(null);
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ["note", noteId] });
      onToast("Anexo removido.");
    },
    onError: () => onToast("Não foi possível remover o anexo."),
  });

  function exec(command: string, value?: string) {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    handleContentChange();
  }

  function handleContentChange() {
    const el = editorRef.current;
    if (el) {
      const text = el.innerText.trim();
      setWordCount(text ? text.split(/\s+/).length : 0);
    }
    scheduleSave();
  }

  function insertChecklist() {
    editorRef.current?.focus();
    document.execCommand(
      "insertHTML",
      false,
      '<ul class="checklist"><li><input type="checkbox"><span>Item</span></li></ul><p><br></p>',
    );
    handleContentChange();
  }

  function applyLink(event: FormEvent) {
    event.preventDefault();
    const raw = linkUrl.trim();
    if (!raw) return;
    const url = /^(https?:\/\/|mailto:)/i.test(raw) ? raw : `https://${raw}`;
    setShowLink(false);
    setLinkUrl("");
    exec("createLink", url);
  }

  async function handleFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploading(true);
    try {
      for (const file of list) {
        if (file.size > 8 * 1024 * 1024) {
          onToast(`“${file.name}” passa de 8 MB e não foi anexado.`);
          continue;
        }
        const { dataBase64 } = await fileToBase64(file);
        const { attachment } = await api.uploadAttachment({
          noteId,
          filename: file.name,
          contentType: file.type || "application/octet-stream",
          dataBase64,
        });
        if (attachment.isImage && editorRef.current) {
          editorRef.current.focus();
          document.execCommand(
            "insertHTML",
            false,
            `<img src="${attachment.url}" alt="${file.name.replace(/"/g, "")}"><p><br></p>`,
          );
          handleContentChange();
        } else {
          onToast(`Anexo “${file.name}” adicionado.`);
        }
      }
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ["note", noteId] });
    } catch {
      onToast("Não foi possível anexar o arquivo.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function onPaste(event: ClipboardEvent<HTMLDivElement>) {
    const files = Array.from(event.clipboardData.files);
    if (files.length > 0) {
      event.preventDefault();
      void handleFiles(files);
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) {
      event.preventDefault();
      void handleFiles(files);
    }
  }

  function onEditorClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.tagName === "INPUT" && (target as HTMLInputElement).type === "checkbox") {
      const input = target as HTMLInputElement;
      if (input.checked) input.setAttribute("checked", "");
      else input.removeAttribute("checked");
      const li = input.closest("li");
      if (li) li.classList.toggle("done", input.checked);
      handleContentChange();
    }
  }

  function addTag(raw: string) {
    const name = raw.trim().replace(/^#+/, "").replace(/\s+/g, " ");
    if (!name) return;
    if (tags.some((t) => normalize(t) === normalize(name))) {
      setTagInput("");
      return;
    }
    const next = [...tags, name];
    setTags(next);
    setTagInput("");
    updateMutation.mutate({ id: noteId, tags: next });
  }

  function removeTag(name: string) {
    const next = tags.filter((t) => t !== name);
    setTags(next);
    updateMutation.mutate({ id: noteId, tags: next });
  }

  function exportNote(format: "md" | "html") {
    const el = editorRef.current;
    const safeTitle = (title.trim() || "nota-sem-titulo").replace(/[^\wÀ-ÿ -]+/g, "").trim().replace(/\s+/g, "-").toLowerCase();
    const content =
      format === "md"
        ? `# ${title.trim() || "Sem título"}\n\n${el?.innerText ?? ""}\n`
        : `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${title.trim() || "Sem título"}</title></head><body><h1>${title.trim() || "Sem título"}</h1>${el?.innerHTML ?? ""}</body></html>`;
    const blob = new Blob([content], { type: format === "md" ? "text/markdown" : "text/html" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${safeTitle || "nota"}.${format}`;
    anchor.click();
    URL.revokeObjectURL(url);
    setShowMenu(false);
  }

  if (noteQuery.isPending) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--surface-2)] text-sm text-[var(--dim)]">
        Abrindo nota…
      </div>
    );
  }
  if (!note) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--surface-2)] p-6 text-center">
        <FileText size={36} className="text-[var(--dim)]" />
        <p className="text-[var(--dim)]">Esta nota não existe mais.</p>
        <button type="button" onClick={onBack} className="rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]">
          Voltar às notas
        </button>
      </div>
    );
  }

  const trashed = Boolean(note.trashedAt);
  const reminderDate = reminderAt ? new Date(reminderAt) : null;
  const reminderOverdue = reminderDate ? reminderDate.getTime() < Date.now() && !trashed : false;
  const fileAttachments = note.attachments.filter((a) => !a.isImage);
  const imageAttachments = note.attachments.filter((a) => a.isImage);

  return (
    <div className="flex h-full min-w-0 flex-col bg-[var(--surface-2)]">
      {/* Top bar */}
      <div className="flex items-center gap-1 border-b border-[var(--border)] px-3 pt-safe sm:px-4">
        <button type="button" aria-label="Voltar para a lista de notas" onClick={onBack} className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--bg)] lg:hidden">
          <ChevronLeft size={22} />
        </button>
        <label className="sr-only" htmlFor={`notebook-select-${noteId}`}>Caderno da nota</label>
        <div className="flex min-w-0 items-center gap-1.5 text-sm text-[var(--dim)]">
          <BookOpen size={16} className="flex-none" />
          <select
            id={`notebook-select-${noteId}`}
            value={notebookId ?? ""}
            disabled={trashed}
            onChange={(e) => {
              const value = e.target.value ? Number(e.target.value) : null;
              setNotebookId(value);
              updateMutation.mutate({ id: noteId, notebookId: value });
            }}
            className="max-w-[170px] truncate bg-transparent py-2 font-medium text-[var(--text)] outline-none disabled:opacity-60"
          >
            <option value="">Caixa de entrada</option>
            {notebooks.map((nb) => (
              <option key={nb.id} value={nb.id}>{nb.name}</option>
            ))}
          </select>
        </div>
        <span className="ml-auto hidden text-xs text-[var(--dim)] sm:block" role="status">
          {saveStatus === "saving" && "Salvando…"}
          {saveStatus === "saved" && savedAt && `Salvo às ${timeFmt.format(savedAt)}`}
          {saveStatus === "error" && "Erro ao salvar"}
          {uploading && "Enviando anexo…"}
        </span>
        <button
          type="button"
          aria-label={isPinned ? "Desafixar nota" : "Fixar nota no topo"}
          title={isPinned ? "Desafixar" : "Fixar no topo"}
          disabled={trashed}
          onClick={() => {
            const next = !isPinned;
            setIsPinned(next);
            updateMutation.mutate({ id: noteId, isPinned: next });
          }}
          className={`flex h-10 w-10 items-center justify-center rounded-full hover:bg-[var(--bg)] disabled:opacity-50 ${isPinned ? "text-[var(--accent-dark)]" : "text-[var(--dim)]"}`}
        >
          <Pin size={18} fill={isPinned ? "currentColor" : "none"} />
        </button>
        <button
          type="button"
          aria-label={isFavorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}
          title={isFavorite ? "Remover dos favoritos" : "Favoritar"}
          disabled={trashed}
          onClick={() => {
            const next = !isFavorite;
            setIsFavorite(next);
            updateMutation.mutate({ id: noteId, isFavorite: next });
          }}
          className={`flex h-10 w-10 items-center justify-center rounded-full hover:bg-[var(--bg)] disabled:opacity-50 ${isFavorite ? "text-[var(--amber)]" : "text-[var(--dim)]"}`}
        >
          <Star size={18} fill={isFavorite ? "currentColor" : "none"} />
        </button>
        <div className="relative">
          <button type="button" aria-label="Mais ações da nota" onClick={() => setShowMenu((v) => !v)} className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--bg)]">
            <MoreHorizontal size={20} />
          </button>
          {showMenu && (
            <div className="fade-in absolute right-0 top-11 z-30 w-60 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-2)] py-1.5 shadow-xl">
              <button type="button" onClick={() => { setShowMenu(false); duplicateMutation.mutate(); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-[var(--text)] hover:bg-[var(--bg)]">
                <Copy size={16} /> Duplicar nota
              </button>
              <button type="button" onClick={() => exportNote("md")} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-[var(--text)] hover:bg-[var(--bg)]">
                <Download size={16} /> Exportar como Markdown
              </button>
              <button type="button" onClick={() => exportNote("html")} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-[var(--text)] hover:bg-[var(--bg)]">
                <Download size={16} /> Exportar como HTML
              </button>
              <div className="my-1.5 border-t border-[var(--border)]" />
              {trashed ? (
                <>
                  <button type="button" onClick={() => { setShowMenu(false); restoreMutation.mutate(); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-[var(--text)] hover:bg-[var(--bg)]">
                    <RotateCcw size={16} /> Restaurar da lixeira
                  </button>
                  <button type="button" onClick={() => { setShowMenu(false); onRequestDeleteForever({ id: noteId, title }); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-[var(--danger)] hover:bg-[var(--bg)]">
                    <Trash2 size={16} /> Excluir definitivamente
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => { setShowMenu(false); onRequestTrash({ id: noteId, title }); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-[var(--danger)] hover:bg-[var(--bg)]">
                  <Trash2 size={16} /> Mover para a lixeira
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {trashed && (
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-sm text-[var(--dim)]">
          <span className="flex items-center gap-2"><Trash2 size={15} /> Esta nota está na lixeira.</span>
          <button type="button" onClick={() => restoreMutation.mutate()} className="font-semibold text-[var(--accent-dark)]">
            Restaurar
          </button>
          <button type="button" onClick={() => onRequestDeleteForever({ id: noteId, title })} className="font-semibold text-[var(--danger)]">
            Excluir definitivamente
          </button>
        </div>
      )}

      {/* Formatting toolbar */}
      {!trashed && (
        <div className="relative border-b border-[var(--border)]">
          <div className="thin-scroll flex items-center gap-0.5 overflow-x-auto px-3 py-1.5">
            <ToolbarButton label="Desfazer" onClick={() => exec("undo")}><Undo2 size={17} /></ToolbarButton>
            <ToolbarButton label="Refazer" onClick={() => exec("redo")}><Redo2 size={17} /></ToolbarButton>
            <span className="mx-1 h-5 w-px flex-none bg-[var(--border)]" />
            <ToolbarButton label="Negrito" onClick={() => exec("bold")}><Bold size={17} /></ToolbarButton>
            <ToolbarButton label="Itálico" onClick={() => exec("italic")}><Italic size={17} /></ToolbarButton>
            <ToolbarButton label="Sublinhado" onClick={() => exec("underline")}><Underline size={17} /></ToolbarButton>
            <ToolbarButton label="Tachado" onClick={() => exec("strikeThrough")}><Strikethrough size={17} /></ToolbarButton>
            <ToolbarButton label="Destacar texto" onClick={() => exec("hiliteColor", "#ffe58a")}><Highlighter size={17} /></ToolbarButton>
            <span className="mx-1 h-5 w-px flex-none bg-[var(--border)]" />
            <ToolbarButton label="Título grande" onClick={() => exec("formatBlock", "h1")}><Heading1 size={18} /></ToolbarButton>
            <ToolbarButton label="Subtítulo" onClick={() => exec("formatBlock", "h2")}><Heading2 size={18} /></ToolbarButton>
            <ToolbarButton label="Texto normal" onClick={() => exec("formatBlock", "p")}><FileText size={16} /></ToolbarButton>
            <span className="mx-1 h-5 w-px flex-none bg-[var(--border)]" />
            <ToolbarButton label="Lista com marcadores" onClick={() => exec("insertUnorderedList")}><List size={17} /></ToolbarButton>
            <ToolbarButton label="Lista numerada" onClick={() => exec("insertOrderedList")}><ListOrdered size={17} /></ToolbarButton>
            <ToolbarButton label="Lista de tarefas" onClick={insertChecklist}><ListChecks size={17} /></ToolbarButton>
            <ToolbarButton label="Citação" onClick={() => exec("formatBlock", "blockquote")}><Quote size={16} /></ToolbarButton>
            <ToolbarButton label="Bloco de código" onClick={() => exec("formatBlock", "pre")}><Code size={17} /></ToolbarButton>
            <ToolbarButton label="Linha divisória" onClick={() => exec("insertHorizontalRule")}><Minus size={17} /></ToolbarButton>
            <span className="mx-1 h-5 w-px flex-none bg-[var(--border)]" />
            <ToolbarButton label="Inserir link" onClick={() => setShowLink((v) => !v)}><Link2 size={17} /></ToolbarButton>
            <ToolbarButton label="Inserir imagem ou anexo" onClick={() => fileInputRef.current?.click()}><ImagePlus size={17} /></ToolbarButton>
            <ToolbarButton label="Limpar formatação" onClick={() => exec("removeFormat")}><Eraser size={16} /></ToolbarButton>
          </div>
          {showLink && (
            <form onSubmit={applyLink} className="fade-in absolute left-3 top-full z-30 mt-1 flex w-[min(92vw,360px)] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2.5 shadow-xl">
              <label className="sr-only" htmlFor={`link-url-${noteId}`}>Endereço do link</label>
              <input
                id={`link-url-${noteId}`}
                autoFocus
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://exemplo.com"
                className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              <button type="submit" className="flex-none rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--on-accent)]">
                Aplicar
              </button>
            </form>
          )}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            aria-label="Escolher imagem ou arquivo para anexar"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleFiles(e.target.files);
            }}
          />
        </div>
      )}

      {/* Page */}
      <div className="thin-scroll flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[760px] px-5 pb-16 pt-6 sm:px-8">
          <label className="sr-only" htmlFor={`note-title-${noteId}`}>Título da nota</label>
          <input
            id={`note-title-${noteId}`}
            {...FIELDS.updateNote.title}
            value={title}
            disabled={trashed}
            onChange={(e) => {
              setTitle(e.target.value);
              titleRef.current = e.target.value;
              scheduleSave();
            }}
            placeholder="Sem título"
            className="font-serif-note w-full bg-transparent text-[34px] font-bold leading-tight text-[var(--text)] outline-none placeholder:text-[var(--dim)] disabled:opacity-70"
          />
          <p className="mt-2 text-xs text-[var(--dim)]">
            Criada em {dateTimeFmt.format(new Date(note.createdAt))} · Atualizada {relativeDate(note.updatedAt).toLowerCase()}
          </p>

          {/* Tags + reminder */}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {tags.map((tag) => (
              <span key={tag} className="flex items-center gap-1 rounded-full bg-[var(--bg)] py-1 pl-2.5 pr-1 text-xs font-medium text-[var(--text)]">
                <Tag size={11} className="text-[var(--dim)]" />
                {tag}
                {!trashed && (
                  <button type="button" aria-label={`Remover tag ${tag}`} onClick={() => removeTag(tag)} className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--dim)] hover:text-[var(--danger)]">
                    <X size={12} />
                  </button>
                )}
              </span>
            ))}
            {!trashed && (
              <>
                <label className="sr-only" htmlFor={`tag-input-${noteId}`}>Adicionar tag</label>
                <input
                  id={`tag-input-${noteId}`}
                  value={tagInput}
                  list={`tag-suggestions-${noteId}`}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      addTag(tagInput);
                    }
                  }}
                  onBlur={() => addTag(tagInput)}
                  placeholder="+ tag"
                  className="w-24 rounded-full border border-dashed border-[var(--border)] bg-transparent px-2.5 py-1 text-xs text-[var(--text)] outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
                />
                <datalist id={`tag-suggestions-${noteId}`}>
                  {allTags.filter((t) => !tags.includes(t)).map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </>
            )}
            <span className="relative ml-auto">
              <button
                type="button"
                aria-label={reminderAt ? "Editar lembrete" : "Adicionar lembrete"}
                disabled={trashed}
                onClick={() => setShowReminder((v) => !v)}
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
                  reminderOverdue
                    ? "bg-red-100 text-[var(--danger)] dark:bg-red-950"
                    : reminderAt
                      ? "bg-amber-100 text-[var(--amber)] dark:bg-amber-950"
                      : "text-[var(--dim)] hover:bg-[var(--bg)]"
                }`}
              >
                <Bell size={13} />
                {reminderDate ? dateTimeFmt.format(reminderDate) : "Lembrete"}
              </button>
              {showReminder && (
                <span className="fade-in absolute right-0 top-full z-30 mt-1 block w-64 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 shadow-xl">
                  <label className="mb-1.5 block text-xs font-medium text-[var(--dim)]" htmlFor={`reminder-${noteId}`}>
                    Lembrar em
                  </label>
                  <input
                    id={`reminder-${noteId}`}
                    type="datetime-local"
                    defaultValue={reminderDate ? toLocalInputValue(reminderDate) : ""}
                    onChange={(e) => {
                      const value = e.target.value ? new Date(e.target.value).toISOString() : null;
                      setReminderAt(value);
                      updateMutation.mutate({ id: noteId, reminderAt: value });
                    }}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                  <span className="mt-2 flex gap-2">
                    <button type="button" onClick={() => setShowReminder(false)} className="flex-1 rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--on-accent)]">
                      Pronto
                    </button>
                    {reminderAt && (
                      <button
                        type="button"
                        onClick={() => {
                          setReminderAt(null);
                          updateMutation.mutate({ id: noteId, reminderAt: null });
                          setShowReminder(false);
                        }}
                        className="flex-1 rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium text-[var(--danger)]"
                      >
                        Remover
                      </button>
                    )}
                  </span>
                </span>
              )}
            </span>
          </div>

          <div
            ref={editorRef}
            role="textbox"
            aria-multiline="true"
            aria-label="Conteúdo da nota"
            contentEditable={!trashed}
            suppressContentEditableWarning
            data-placeholder="Comece a escrever… Cole uma imagem ou arraste um arquivo para anexar."
            onInput={handleContentChange}
            onClick={onEditorClick}
            onPaste={onPaste}
            onDrop={onDrop}
            onDragOver={(e) => e.preventDefault()}
            className="note-editor mt-5 min-h-[45dvh]"
          />

          {(fileAttachments.length > 0 || imageAttachments.length > 0) && (
            <div className="mt-10 border-t border-[var(--border)] pt-5">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
                <Paperclip size={15} /> Anexos ({note.attachments.length})
              </h3>
              <ul className="space-y-2">
                {note.attachments.map((att: Attachment) => (
                  <li key={att.id} className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
                    {att.isImage ? (
                      <img src={att.url} alt="" className="h-10 w-10 flex-none rounded-lg object-cover" />
                    ) : (
                      <span className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-[var(--bg)] text-[var(--dim)]">
                        <FileText size={18} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-[var(--text)]">{att.filename}</span>
                      <span className="block text-xs text-[var(--dim)]">{formatBytes(att.sizeBytes)}</span>
                    </span>
                    <a
                      href={att.url}
                      download={att.filename}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Baixar anexo ${att.filename}`}
                      className="flex h-9 w-9 flex-none items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--bg)] hover:text-[var(--text)]"
                    >
                      <Download size={17} />
                    </a>
                    {confirmDeleteAtt === att.id ? (
                      <button
                        type="button"
                        onClick={() => deleteAttMutation.mutate(att.id)}
                        className="flex-none rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-xs font-semibold text-white"
                      >
                        Excluir?
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Remover anexo ${att.filename}`}
                        onClick={() => setConfirmDeleteAtt(att.id)}
                        className="flex h-9 w-9 flex-none items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--bg)] hover:text-[var(--danger)]"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3 border-t border-[var(--border)] px-4 py-2 pb-safe text-xs text-[var(--dim)]">
        <span>{wordCount} {wordCount === 1 ? "palavra" : "palavras"}</span>
        <span className="sm:hidden" role="status">
          {saveStatus === "saving" && "· Salvando…"}
          {saveStatus === "saved" && savedAt && `· Salvo às ${timeFmt.format(savedAt)}`}
          {saveStatus === "error" && "· Erro ao salvar"}
        </span>
        {reminderOverdue && <span className="font-medium text-[var(--danger)]">Lembrete vencido</span>}
      </div>
    </div>
  );
}

function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function NoteCard({
  note,
  notebookName,
  onOpen,
}: {
  note: NoteSummary;
  notebookName: string | null;
  onOpen: () => void;
}) {
  const reminder = note.reminderAt ? new Date(note.reminderAt) : null;
  const overdue = reminder ? reminder.getTime() < Date.now() && !note.trashedAt : false;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Abrir nota ${note.title.trim() || "Sem título"}`}
      className="group w-full rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-4 text-left shadow-sm transition hover:border-[var(--accent)]"
    >
      <span className="flex items-start gap-2">
        <span className="font-serif-note min-w-0 flex-1 truncate text-[17px] font-bold text-[var(--text)]">
          {note.title.trim() || "Sem título"}
        </span>
        {note.isPinned && <Pin size={14} className="mt-1 flex-none text-[var(--accent-dark)]" fill="currentColor" />}
        {note.isFavorite && <Star size={14} className="mt-1 flex-none text-[var(--amber)]" fill="currentColor" />}
      </span>
      <span className="mt-1 line-clamp-2 block text-sm leading-relaxed text-[var(--dim)]">{snippetFor(note, "")}</span>
      <span className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--dim)]">
        <span>{relativeDate(note.updatedAt)}</span>
        {notebookName && <span>· {notebookName}</span>}
        {note.attachmentCount > 0 && (
          <span className="flex items-center gap-0.5"><Paperclip size={11} /> {note.attachmentCount}</span>
        )}
        {reminder && (
          <span className={`flex items-center gap-0.5 font-medium ${overdue ? "text-[var(--danger)]" : "text-[var(--amber)]"}`}>
            <Bell size={11} /> {dateTimeFmt.format(reminder)}
          </span>
        )}
      </span>
      {note.tags.length > 0 && (
        <span className="mt-2 flex flex-wrap gap-1">
          {note.tags.slice(0, 4).map((tag) => (
            <span key={tag} className="rounded-full bg-[var(--bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--dim)]">#{tag}</span>
          ))}
        </span>
      )}
    </button>
  );
}

function HomeView({
  state,
  onOpenNote,
  onCreateFromTemplate,
  onOpenFilter,
  onNewNotebook,
  onToast,
}: {
  state: State;
  onOpenNote: (id: number) => void;
  onCreateFromTemplate: (templateId: string) => void;
  onOpenFilter: (filter: Filter) => void;
  onNewNotebook: () => void;
  onToast: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [scratch, setScratch] = useState(state.scratchpad);
  const scratchDirty = useRef(false);
  const scratchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!scratchDirty.current) setScratch(state.scratchpad);
  }, [state.scratchpad]);

  const saveScratch = useMutation({
    mutationFn: (text: string) => api.saveScratchpad({ text }),
    onError: () => onToast("Não foi possível salvar o rascunho."),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["state"] }),
  });

  const active = state.notes.filter((n) => !n.trashedAt);
  const recent = [...active].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)).slice(0, 6);
  const favorites = active.filter((n) => n.isFavorite).slice(0, 4);
  const reminders = active
    .filter((n) => n.reminderAt)
    .sort((a, b) => +new Date(a.reminderAt ?? 0) - +new Date(b.reminderAt ?? 0))
    .slice(0, 5);
  const notebookName = (id: number | null) => state.notebooks.find((nb) => nb.id === id)?.name ?? null;

  const hour = new Date().getHours();
  const greeting = hour < 6 ? "Boa madrugada" : hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const todayLong = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" }).format(new Date());

  function handleScratch(value: string) {
    setScratch(value);
    scratchDirty.current = true;
    if (scratchTimer.current) clearTimeout(scratchTimer.current);
    scratchTimer.current = setTimeout(() => {
      scratchDirty.current = false;
      saveScratch.mutate(value);
    }, 700);
  }

  async function scratchToNote() {
    const text = scratch.trim();
    if (!text) return;
    try {
      const [firstLine, ...rest] = text.split("\n");
      const body = rest.join("\n").trim();
      const html = body
        ? body.split(/\n+/).map((line) => `<p>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join("")
        : "";
      const { id } = await api.createNote({
        notebookId: null,
        title: (firstLine ?? "").slice(0, 120),
        contentHtml: html,
        contentText: body,
      });
      if (scratchTimer.current) clearTimeout(scratchTimer.current);
      setScratch("");
      scratchDirty.current = false;
      saveScratch.mutate("");
      void queryClient.invalidateQueries({ queryKey: ["state"] });
      onToast("Rascunho transformado em nota.");
      onOpenNote(id);
    } catch {
      onToast("Não foi possível criar a nota a partir do rascunho.");
    }
  }

  return (
    <div className="thin-scroll h-full overflow-y-auto bg-[var(--bg)]">
      <div className="mx-auto w-full max-w-[980px] px-4 pb-24 pt-safe sm:px-6 lg:pb-12">
        <header className="pb-2 pl-12 pt-6 lg:pl-0">
          <p className="flex items-center gap-2 text-sm text-[var(--dim)] first-letter:uppercase">
            <CalendarDays size={15} /> {todayLong}
          </p>
          <h1 className="font-serif-note mt-1 text-3xl font-bold text-[var(--text)] sm:text-4xl">{greeting}.</h1>
          <p className="mt-1.5 text-sm text-[var(--dim)]">
            {active.length === 0
              ? "Seu caderno está pronto. Crie a primeira nota ou comece por um modelo."
              : `Você tem ${active.length} ${active.length === 1 ? "nota" : "notas"} em ${state.notebooks.length} ${state.notebooks.length === 1 ? "caderno" : "cadernos"}.`}
          </p>
        </header>

        {/* Scratch pad + templates */}
        <section aria-label="Captura rápida" className="mt-5 grid gap-4 md:grid-cols-5">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-4 shadow-sm md:col-span-3">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
                <NotebookPen size={16} className="text-[var(--accent-dark)]" /> Bloco de rascunho
              </h2>
              <button
                type="button"
                onClick={() => void scratchToNote()}
                disabled={!scratch.trim()}
                className="rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] disabled:opacity-40"
              >
                Transformar em nota
              </button>
            </div>
            <label className="sr-only" htmlFor="scratchpad">Bloco de rascunho</label>
            <textarea
              id="scratchpad"
              {...FIELDS.saveScratchpad.text}
              value={scratch}
              onChange={(e) => handleScratch(e.target.value)}
              placeholder="Anote aqui aquela ideia rápida… fica salvo automaticamente."
              rows={5}
              className="w-full resize-none rounded-xl bg-[var(--bg)] p-3 text-[15px] leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--dim)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-4 shadow-sm md:col-span-2">
            <h2 className="mb-3 text-sm font-semibold text-[var(--text)]">Nova nota a partir de modelo</h2>
            <ul className="space-y-1">
              {TEMPLATES.map((template) => (
                <li key={template.id}>
                  <button
                    type="button"
                    onClick={() => onCreateFromTemplate(template.id)}
                    aria-label={`Criar nota: ${template.label}`}
                    className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-[var(--bg)]"
                  >
                    <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-[var(--bg)] text-[var(--accent-dark)]">
                      {template.id === "checklist" ? <ListChecks size={17} /> : template.id === "journal" ? <BookOpen size={17} /> : <FileText size={17} />}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-[var(--text)]">{template.label}</span>
                      <span className="block truncate text-xs text-[var(--dim)]">{template.description}</span>
                    </span>
                    <Plus size={16} className="ml-auto flex-none text-[var(--dim)]" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {reminders.length > 0 && (
          <section aria-label="Próximos lembretes" className="mt-8">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text)]">
                <Bell size={17} className="text-[var(--amber)]" /> Lembretes
              </h2>
              <button type="button" onClick={() => onOpenFilter({ kind: "reminders" })} className="text-sm font-medium text-[var(--accent-dark)]">
                Ver todos
              </button>
            </div>
            <ul className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] shadow-sm">
              {reminders.map((note) => {
                const when = new Date(note.reminderAt ?? "");
                const overdue = when.getTime() < Date.now();
                return (
                  <li key={note.id}>
                    <button type="button" onClick={() => onOpenNote(note.id)} aria-label={`Abrir nota ${note.title.trim() || "Sem título"}`} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--bg)]">
                      <span className={`flex h-9 w-9 flex-none items-center justify-center rounded-full ${overdue ? "bg-red-100 text-[var(--danger)] dark:bg-red-950" : "bg-amber-100 text-[var(--amber)] dark:bg-amber-950"}`}>
                        <Bell size={16} />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--text)]">{note.title.trim() || "Sem título"}</span>
                      <span className={`flex-none text-xs font-medium ${overdue ? "text-[var(--danger)]" : "text-[var(--dim)]"}`}>
                        {overdue ? "Vencido · " : ""}{dateTimeFmt.format(when)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section aria-label="Notas recentes" className="mt-8">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-[var(--text)]">Notas recentes</h2>
            {active.length > 0 && (
              <button type="button" onClick={() => onOpenFilter({ kind: "all" })} className="text-sm font-medium text-[var(--accent-dark)]">
                Ver todas
              </button>
            )}
          </div>
          {recent.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
              <NotebookPen size={34} className="mx-auto text-[var(--dim)]" />
              <p className="mt-3 font-medium text-[var(--text)]">Nenhuma nota ainda</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">
                Capture ideias, listas e textos. Organize em cadernos, marque com tags e encontre tudo pela busca.
              </p>
              <button type="button" onClick={() => onCreateFromTemplate("blank")} className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)]">
                Criar primeira nota
              </button>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {recent.map((note) => (
                <NoteCard key={note.id} note={note} notebookName={notebookName(note.notebookId)} onOpen={() => onOpenNote(note.id)} />
              ))}
            </div>
          )}
        </section>

        {favorites.length > 0 && (
          <section aria-label="Favoritos" className="mt-8">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text)]">
                <Star size={17} className="text-[var(--amber)]" fill="currentColor" /> Favoritos
              </h2>
              <button type="button" onClick={() => onOpenFilter({ kind: "favorites" })} className="text-sm font-medium text-[var(--accent-dark)]">
                Ver todos
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {favorites.map((note) => (
                <NoteCard key={note.id} note={note} notebookName={notebookName(note.notebookId)} onOpen={() => onOpenNote(note.id)} />
              ))}
            </div>
          </section>
        )}

        <section aria-label="Cadernos" className="mt-8">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text)]">
              <BookOpen size={17} className="text-[var(--accent-dark)]" /> Cadernos
            </h2>
            <button type="button" onClick={onNewNotebook} className="flex items-center gap-1 text-sm font-medium text-[var(--accent-dark)]">
              <FolderPlus size={15} /> Novo caderno
            </button>
          </div>
          {state.notebooks.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-6 text-center text-sm text-[var(--dim)]">
              Nenhum caderno ainda. Crie cadernos para separar trabalho, estudos, pessoal…
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {state.notebooks.map((nb) => (
                <button
                  key={nb.id}
                  type="button"
                  onClick={() => onOpenFilter({ kind: "notebook", id: nb.id, name: nb.name })}
                  aria-label={`Abrir caderno ${nb.name}`}
                  className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-4 text-left shadow-sm transition hover:border-[var(--accent)]"
                >
                  <span className="flex h-11 w-11 flex-none items-center justify-center rounded-xl text-white" style={{ backgroundColor: nb.color }}>
                    <BookOpen size={20} />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-[var(--text)]">{nb.name}</span>
                    <span className="block text-xs text-[var(--dim)]">{nb.noteCount} {nb.noteCount === 1 ? "nota" : "notas"}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const stateQuery = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const state = stateQuery.data;

  const [filter, setFilter] = useState<Filter>({ kind: "home" });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortMode>("updated");
  const [density, setDensity] = useState<"cozy" | "compact">("cozy");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [editorOpenMobile, setEditorOpenMobile] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [notebookModal, setNotebookModal] = useState<{ notebook: Notebook | null } | null>(null);
  const [tagModal, setTagModal] = useState<string | null>(null);
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3600);
  }, []);

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["state"] });
  }, [queryClient]);

  const createNoteMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.createNote>[0]) => api.createNote(args),
    onError: () => showToast("Não foi possível criar a nota."),
    onSettled: invalidate,
  });

  const createNotebookMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.createNotebook>[0]) => api.createNotebook(args),
    onError: () => showToast("Não foi possível criar o caderno."),
    onSettled: invalidate,
  });
  const updateNotebookMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.updateNotebook>[0]) => api.updateNotebook(args),
    onError: () => showToast("Não foi possível salvar o caderno."),
    onSettled: invalidate,
  });
  const deleteNotebookMutation = useMutation({
    mutationFn: (id: number) => api.deleteNotebook({ id }),
    onSuccess: () => showToast("Caderno excluído. As notas foram para a Caixa de entrada."),
    onError: () => showToast("Não foi possível excluir o caderno."),
    onSettled: invalidate,
  });
  const trashMutation = useMutation({
    mutationFn: (id: number) => api.trashNote({ id }),
    onSuccess: () => showToast("Nota movida para a lixeira."),
    onError: () => showToast("Não foi possível mover a nota para a lixeira."),
    onSettled: invalidate,
  });
  const deleteForeverMutation = useMutation({
    mutationFn: (id: number) => api.deleteNoteForever({ id }),
    onSuccess: () => showToast("Nota excluída definitivamente."),
    onError: () => showToast("Não foi possível excluir a nota."),
    onSettled: invalidate,
  });
  const emptyTrashMutation = useMutation({
    mutationFn: () => api.emptyTrash({}),
    onSuccess: (data) => showToast(data.deleted === 1 ? "1 nota excluída definitivamente." : `${data.deleted} notas excluídas definitivamente.`),
    onError: () => showToast("Não foi possível esvaziar a lixeira."),
    onSettled: invalidate,
  });
  const renameTagMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.renameTag>[0]) => api.renameTag(args),
    onSuccess: () => showToast("Tag renomeada."),
    onError: () => showToast("Não foi possível renomear a tag."),
    onSettled: invalidate,
  });
  const deleteTagMutation = useMutation({
    mutationFn: (name: string) => api.deleteTag({ name }),
    onSuccess: () => showToast("Tag removida de todas as notas."),
    onError: () => showToast("Não foi possível remover a tag."),
    onSettled: invalidate,
  });
  const toggleFavoriteMutation = useMutation({
    mutationFn: (args: { id: number; isFavorite: boolean }) => api.updateNote(args),
    onError: () => showToast("Não foi possível atualizar a nota."),
    onSettled: invalidate,
  });

  const notes = useMemo(() => state?.notes ?? [], [state]);
  const notebooks = useMemo(() => state?.notebooks ?? [], [state]);

  const counts = useMemo(() => {
    const active = notes.filter((n) => !n.trashedAt);
    return {
      all: active.length,
      inbox: active.filter((n) => n.notebookId == null).length,
      favorites: active.filter((n) => n.isFavorite).length,
      reminders: active.filter((n) => n.reminderAt).length,
      trash: notes.filter((n) => n.trashedAt).length,
    };
  }, [notes]);

  const filteredNotes = useMemo(() => {
    let list = notes.filter((note) => {
      switch (filter.kind) {
        case "home": return false;
        case "all": return !note.trashedAt;
        case "inbox": return !note.trashedAt && note.notebookId == null;
        case "favorites": return !note.trashedAt && note.isFavorite;
        case "reminders": return !note.trashedAt && Boolean(note.reminderAt);
        case "trash": return Boolean(note.trashedAt);
        case "notebook": return !note.trashedAt && note.notebookId === filter.id;
        case "tag": return !note.trashedAt && note.tags.includes(filter.name);
      }
    });
    const q = normalize(search.trim());
    if (q) {
      list = list.filter((note) => {
        const notebookName = notebooks.find((nb) => nb.id === note.notebookId)?.name ?? "";
        return normalize(`${note.title} ${note.contentText} ${note.tags.join(" ")} ${notebookName}`).includes(q);
      });
    }
    const sorted = [...list].sort((a, b) => {
      if (filter.kind === "reminders") {
        return +new Date(a.reminderAt ?? 0) - +new Date(b.reminderAt ?? 0);
      }
      if (a.isPinned !== b.isPinned && filter.kind !== "trash") return a.isPinned ? -1 : 1;
      if (sort === "title") return (a.title.trim() || "Sem título").localeCompare(b.title.trim() || "Sem título", "pt-BR");
      if (sort === "created") return +new Date(b.createdAt) - +new Date(a.createdAt);
      return +new Date(b.updatedAt) - +new Date(a.updatedAt);
    });
    return sorted;
  }, [notes, notebooks, filter, search, sort]);

  // Keep a sensible selection on desktop when the filter changes.
  const prevFilterKey = useRef(filterKey(filter));
  useEffect(() => {
    const key = filterKey(filter);
    if (key !== prevFilterKey.current) {
      prevFilterKey.current = key;
      if (filter.kind !== "home") {
        // Keep an explicit selection (e.g. a just-created note whose row has
        // not landed in the list yet); only auto-pick when nothing is open.
        setSelectedId((current) => current ?? (filteredNotes[0]?.id ?? null));
      }
    }
  }, [filter, filteredNotes]);

  const openNote = useCallback((id: number) => {
    setSelectedId(id);
    setEditorOpenMobile(true);
    setSidebarOpen(false);
  }, []);

  const createFromTemplate = useCallback(
    (templateId: string) => {
      const template = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0];
      if (!template) return;
      const notebookId = filter.kind === "notebook" ? filter.id : null;
      const title =
        template.id === "journal"
          ? `Diário — ${dateFmt.format(new Date())}`
          : template.title;
      createNoteMutation.mutate(
        { notebookId, title, contentHtml: template.html, contentText: template.text },
        {
          onSuccess: async (data) => {
            if (filter.kind === "tag") {
              await api.updateNote({ id: data.id, tags: [filter.name] }).catch(() => undefined);
              invalidate();
            } else if (filter.kind === "home" || filter.kind === "trash" || filter.kind === "reminders" || filter.kind === "favorites") {
              setFilter(notebookId ? { kind: "notebook", id: notebookId, name: notebooks.find((nb) => nb.id === notebookId)?.name ?? "" } : { kind: "all" });
            }
            openNote(data.id);
          },
        },
      );
      setTemplateMenuOpen(false);
      setSidebarOpen(false);
    },
    [createNoteMutation, filter, invalidate, notebooks, openNote],
  );

  // Keyboard shortcuts: Ctrl/Cmd+K search, Ctrl/Cmd+Alt+N new note.
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (filter.kind === "home") setFilter({ kind: "all" });
        setEditorOpenMobile(false);
        setTimeout(() => searchRef.current?.focus(), 60);
      }
      if (mod && event.altKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        createFromTemplate("blank");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createFromTemplate, filter.kind]);

  function selectFilter(next: Filter) {
    setFilter(next);
    setSearch("");
    setSidebarOpen(false);
    setEditorOpenMobile(false);
  }

  function requestTrash(note: { id: number; title: string }) {
    setConfirm({
      title: "Mover para a lixeira?",
      body: `“${note.title.trim() || "Sem título"}” vai para a lixeira e pode ser restaurada depois.`,
      actionLabel: "Mover para a lixeira",
      danger: true,
      onConfirm: () => {
        trashMutation.mutate(note.id);
        if (selectedId === note.id) {
          setSelectedId(null);
          setEditorOpenMobile(false);
        }
      },
    });
  }

  function requestDeleteForever(note: { id: number; title: string }) {
    setConfirm({
      title: "Excluir definitivamente?",
      body: `“${note.title.trim() || "Sem título"}” e seus anexos serão apagados para sempre. Isso não pode ser desfeito.`,
      actionLabel: "Excluir definitivamente",
      danger: true,
      onConfirm: () => {
        deleteForeverMutation.mutate(note.id);
        if (selectedId === note.id) {
          setSelectedId(null);
          setEditorOpenMobile(false);
        }
      },
    });
  }

  if (stateQuery.isPending) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-[var(--bg)] text-[var(--dim)]">
        <div className="text-center">
          <NotebookPen size={40} className="mx-auto text-[var(--accent-dark)]" />
          <p className="mt-3 text-sm">Abrindo seu caderno…</p>
        </div>
      </div>
    );
  }
  if (stateQuery.error || !state) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center gap-3 bg-[var(--bg)] p-6 text-center">
        <p className="font-medium text-[var(--text)]">Não foi possível abrir o caderno.</p>
        <p className="text-sm text-[var(--dim)]">Verifique sua conexão e tente novamente.</p>
        <button type="button" onClick={() => void stateQuery.refetch()} className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)]">
          Tentar de novo
        </button>
      </div>
    );
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-[var(--sidebar)] text-[var(--sidebar-text)]">
      <div className="px-4 pb-2 pt-safe">
        <div className="relative pt-4">
          <div className="flex overflow-hidden rounded-full bg-[var(--accent)] shadow-lg">
            <button
              type="button"
              onClick={() => createFromTemplate("blank")}
              className="flex flex-1 items-center justify-center gap-2 py-3 text-[15px] font-semibold text-white transition hover:brightness-110"
            >
              <Plus size={19} /> Nova nota
            </button>
            <button
              type="button"
              aria-label="Nova nota a partir de modelo"
              onClick={() => setTemplateMenuOpen((v) => !v)}
              className="flex w-11 items-center justify-center border-l border-white/25 text-white transition hover:brightness-110"
            >
              <ChevronDown size={18} />
            </button>
          </div>
          {templateMenuOpen && (
            <div className="fade-in absolute left-0 right-0 top-full z-40 mt-2 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] py-1.5 text-[var(--text)] shadow-2xl">
              {TEMPLATES.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => createFromTemplate(template.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[var(--bg)]"
                >
                  <span className="text-[var(--accent-dark)]">
                    {template.id === "checklist" ? <ListChecks size={17} /> : template.id === "journal" ? <BookOpen size={17} /> : <FileText size={17} />}
                  </span>
                  <span>
                    <span className="block text-sm font-medium">{template.label}</span>
                    <span className="block text-xs text-[var(--dim)]">{template.description}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <nav aria-label="Navegação do caderno" className="thin-scroll flex-1 overflow-y-auto px-2.5 pb-4">
        <SidebarItem icon={<Home size={18} />} label="Início" active={filter.kind === "home"} onClick={() => selectFilter({ kind: "home" })} />
        <SidebarItem icon={<FileText size={18} />} label="Todas as notas" count={counts.all} active={filter.kind === "all"} onClick={() => selectFilter({ kind: "all" })} />
        <SidebarItem icon={<Inbox size={18} />} label="Caixa de entrada" count={counts.inbox} active={filter.kind === "inbox"} onClick={() => selectFilter({ kind: "inbox" })} />
        <SidebarItem icon={<Star size={18} />} label="Favoritos" count={counts.favorites} active={filter.kind === "favorites"} onClick={() => selectFilter({ kind: "favorites" })} />
        <SidebarItem icon={<Bell size={18} />} label="Lembretes" count={counts.reminders} active={filter.kind === "reminders"} onClick={() => selectFilter({ kind: "reminders" })} />

        <div className="mb-1 mt-6 flex items-center justify-between px-2.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--sidebar-dim)]">Cadernos</span>
          <button type="button" aria-label="Criar novo caderno" onClick={() => setNotebookModal({ notebook: null })} className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--sidebar-dim)] hover:bg-[var(--sidebar-2)] hover:text-white">
            <Plus size={16} />
          </button>
        </div>
        {notebooks.length === 0 && (
          <p className="px-2.5 py-1 text-[13px] leading-relaxed text-[var(--sidebar-dim)]">
            Nenhum caderno ainda. Toque no + para criar o primeiro.
          </p>
        )}
        {notebooks.map((nb) => (
          <div key={nb.id} className="group relative">
            <SidebarItem
              icon={<span className="h-2.5 w-2.5 flex-none rounded-full" style={{ backgroundColor: nb.color }} />}
              label={nb.name}
              count={nb.noteCount}
              active={filter.kind === "notebook" && filter.id === nb.id}
              onClick={() => selectFilter({ kind: "notebook", id: nb.id, name: nb.name })}
            />
            <button
              type="button"
              aria-label={`Editar caderno ${nb.name}`}
              onClick={() => setNotebookModal({ notebook: nb })}
              className="absolute right-8 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[var(--sidebar-dim)] opacity-0 transition hover:bg-[var(--sidebar-2)] hover:text-white focus:opacity-100 group-hover:opacity-100 max-lg:opacity-70"
            >
              <Pencil size={13} />
            </button>
          </div>
        ))}

        <div className="mb-1 mt-6 px-2.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--sidebar-dim)]">Tags</span>
        </div>
        {state.tags.length === 0 && (
          <p className="px-2.5 py-1 text-[13px] leading-relaxed text-[var(--sidebar-dim)]">
            Adicione tags dentro de uma nota para organizá-la aqui.
          </p>
        )}
        {state.tags.map((tag) => (
          <div key={tag.name} className="group relative">
            <SidebarItem
              icon={<Tag size={16} />}
              label={tag.name}
              count={tag.noteCount}
              active={filter.kind === "tag" && filter.name === tag.name}
              onClick={() => selectFilter({ kind: "tag", name: tag.name })}
            />
            <button
              type="button"
              aria-label={`Editar tag ${tag.name}`}
              onClick={() => setTagModal(tag.name)}
              className="absolute right-8 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[var(--sidebar-dim)] opacity-0 transition hover:bg-[var(--sidebar-2)] hover:text-white focus:opacity-100 group-hover:opacity-100 max-lg:opacity-70"
            >
              <Pencil size={13} />
            </button>
          </div>
        ))}

        <div className="mt-6 border-t border-white/10 pt-3">
          <SidebarItem icon={<Trash2 size={18} />} label="Lixeira" count={counts.trash} active={filter.kind === "trash"} onClick={() => selectFilter({ kind: "trash" })} />
        </div>
      </nav>

      <div className="hidden px-4 pb-safe lg:block">
        <p className="pb-3 text-[11px] leading-relaxed text-[var(--sidebar-dim)]">
          Ctrl+K busca · Ctrl+Alt+N nova nota
        </p>
      </div>
    </div>
  );

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Desktop sidebar */}
      <aside className="hidden w-[264px] flex-none lg:block">{sidebar}</aside>

      {/* Mobile drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <button type="button" aria-label="Fechar menu" onClick={() => setSidebarOpen(false)} className="absolute inset-0 bg-black/50" />
          <aside className="fade-in absolute inset-y-0 left-0 w-[300px] max-w-[85vw] shadow-2xl">{sidebar}</aside>
        </div>
      )}

      {filter.kind === "home" ? (
        <main className="relative min-w-0 flex-1">
          <div className="absolute left-3 top-safe z-10 pt-3 lg:hidden">
            <button type="button" aria-label="Abrir menu" onClick={() => setSidebarOpen(true)} className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] shadow-sm">
              <Menu size={20} />
            </button>
          </div>
          <HomeView
            state={state}
            onOpenNote={(id) => {
              setFilter({ kind: "all" });
              openNote(id);
            }}
            onCreateFromTemplate={createFromTemplate}
            onOpenFilter={selectFilter}
            onNewNotebook={() => setNotebookModal({ notebook: null })}
            onToast={showToast}
          />
        </main>
      ) : (
        <>
          {/* Note list */}
          <section
            aria-label="Lista de notas"
            className={`min-w-0 flex-1 flex-col border-r border-[var(--border)] bg-[var(--surface)] lg:flex lg:w-[350px] lg:flex-none ${editorOpenMobile ? "hidden lg:flex" : "flex"}`}
          >
            <div className="border-b border-[var(--border)] px-4 pb-3 pt-safe">
              <div className="flex items-center gap-2 pt-3">
                <button type="button" aria-label="Abrir menu" onClick={() => setSidebarOpen(true)} className="flex h-10 w-10 flex-none items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--bg)] lg:hidden">
                  <Menu size={20} />
                </button>
                <div className="min-w-0 flex-1">
                  <h1 className="truncate text-xl font-bold">{filterTitle(filter)}</h1>
                  <p className="text-xs text-[var(--dim)]">
                    {filteredNotes.length} {filteredNotes.length === 1 ? "nota" : "notas"}
                    {search.trim() && ` para “${search.trim()}”`}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={density === "cozy" ? "Ver lista compacta" : "Ver lista detalhada"}
                  onClick={() => setDensity(density === "cozy" ? "compact" : "cozy")}
                  className="flex h-10 w-10 flex-none items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--bg)]"
                >
                  {density === "cozy" ? <LayoutList size={19} /> : <LayoutGrid size={18} />}
                </button>
              </div>
              <div className="relative mt-3">
                <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
                <label className="sr-only" htmlFor="note-search">Buscar notas</label>
                <input
                  id="note-search"
                  ref={searchRef}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar por título, texto ou tag…"
                  className="w-full rounded-full border border-[var(--border)] bg-[var(--surface-2)] py-2.5 pl-10 pr-10 text-sm outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
                />
                {search && (
                  <button type="button" aria-label="Limpar busca" onClick={() => setSearch("")} className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--bg)]">
                    <X size={15} />
                  </button>
                )}
              </div>
              <div className="mt-2.5 flex items-center gap-2">
                <label className="text-xs text-[var(--dim)]" htmlFor="note-sort">Ordenar</label>
                <select
                  id="note-sort"
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortMode)}
                  className="rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium outline-none"
                >
                  <option value="updated">Atualizadas recentemente</option>
                  <option value="created">Criadas recentemente</option>
                  <option value="title">Título (A–Z)</option>
                </select>
                {filter.kind === "trash" && counts.trash > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirm({
                        title: "Esvaziar a lixeira?",
                        body: `Todas as ${counts.trash} notas da lixeira serão excluídas definitivamente.`,
                        actionLabel: "Esvaziar lixeira",
                        danger: true,
                        onConfirm: () => {
                          emptyTrashMutation.mutate();
                          setSelectedId(null);
                          setEditorOpenMobile(false);
                        },
                      })
                    }
                    className="ml-auto text-xs font-semibold text-[var(--danger)]"
                  >
                    Esvaziar lixeira
                  </button>
                )}
              </div>
            </div>

            <div className="thin-scroll flex-1 overflow-y-auto px-3 py-3 pb-safe">
              {filteredNotes.length === 0 ? (
                <div className="px-3 py-12 text-center">
                  {filter.kind === "trash" ? (
                    <>
                      <Trash2 size={34} className="mx-auto text-[var(--dim)]" />
                      <p className="mt-3 font-medium">Lixeira vazia</p>
                      <p className="mt-1 text-sm text-[var(--dim)]">Notas excluídas aparecem aqui antes de sumirem de vez.</p>
                    </>
                  ) : search.trim() ? (
                    <>
                      <Search size={34} className="mx-auto text-[var(--dim)]" />
                      <p className="mt-3 font-medium">Nada encontrado</p>
                      <p className="mt-1 text-sm text-[var(--dim)]">Nenhuma nota combina com “{search.trim()}”.</p>
                      <button type="button" onClick={() => setSearch("")} className="mt-4 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-medium">
                        Limpar busca
                      </button>
                    </>
                  ) : (
                    <>
                      <NotebookPen size={34} className="mx-auto text-[var(--dim)]" />
                      <p className="mt-3 font-medium">Nenhuma nota aqui ainda</p>
                      <p className="mt-1 text-sm text-[var(--dim)]">
                        {filter.kind === "favorites"
                          ? "Toque na estrela de uma nota para ela aparecer aqui."
                          : filter.kind === "reminders"
                            ? "Adicione um lembrete dentro de uma nota para vê-lo aqui."
                            : "Crie a primeira nota desta lista."}
                      </p>
                      <button type="button" onClick={() => createFromTemplate("blank")} className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)]">
                        Nova nota
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <ul className="space-y-2">
                  {filteredNotes.map((note) => {
                    const notebookName = notebooks.find((nb) => nb.id === note.notebookId)?.name;
                    const reminder = note.reminderAt ? new Date(note.reminderAt) : null;
                    const overdue = reminder ? reminder.getTime() < Date.now() && !note.trashedAt : false;
                    const selected = note.id === selectedId;
                    return (
                      <li key={note.id}>
                        <div
                          className={`group relative w-full rounded-2xl border text-left transition ${
                            selected
                              ? "border-[var(--accent)] bg-[var(--surface-2)] shadow-sm"
                              : "border-transparent hover:border-[var(--border)] hover:bg-[var(--surface-2)]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => openNote(note.id)}
                            aria-label={`Abrir nota ${note.title.trim() || "Sem título"}`}
                            aria-current={selected ? "true" : undefined}
                            className={`block w-full text-left ${density === "cozy" ? "p-3.5" : "px-3.5 py-2.5"}`}
                          >
                            <span className="flex items-start gap-1.5 pr-12">
                              {note.isPinned && !note.trashedAt && <Pin size={13} className="mt-1 flex-none text-[var(--accent-dark)]" fill="currentColor" />}
                              <span className={`min-w-0 flex-1 truncate font-semibold text-[var(--text)] ${density === "cozy" ? "text-[15px]" : "text-sm"}`}>
                                {note.title.trim() || "Sem título"}
                              </span>
                            </span>
                            {density === "cozy" && (
                              <span className="mt-1 line-clamp-2 block text-[13px] leading-relaxed text-[var(--dim)]">
                                {snippetFor(note, search)}
                              </span>
                            )}
                            <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--dim)]">
                              <span>{relativeDate(note.trashedAt ?? note.updatedAt)}</span>
                              {notebookName && filter.kind !== "notebook" && <span>· {notebookName}</span>}
                              {note.attachmentCount > 0 && (
                                <span className="flex items-center gap-0.5"><Paperclip size={10} /> {note.attachmentCount}</span>
                              )}
                              {reminder && !note.trashedAt && (
                                <span className={`flex items-center gap-0.5 font-medium ${overdue ? "text-[var(--danger)]" : "text-[var(--amber)]"}`}>
                                  <Bell size={10} /> {overdue ? "Vencido" : dateTimeFmt.format(reminder)}
                                </span>
                              )}
                              {density === "cozy" && note.tags.slice(0, 3).map((tag) => (
                                <span key={tag} className="rounded-full bg-[var(--bg)] px-1.5 py-px font-medium">#{tag}</span>
                              ))}
                            </span>
                          </button>
                          <span className="absolute right-2 top-2 flex gap-0.5">
                            {!note.trashedAt && (
                              <button
                                type="button"
                                aria-label={note.isFavorite ? `Remover ${note.title.trim() || "nota"} dos favoritos` : `Favoritar ${note.title.trim() || "nota"}`}
                                onClick={() => toggleFavoriteMutation.mutate({ id: note.id, isFavorite: !note.isFavorite })}
                                className={`flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--bg)] ${note.isFavorite ? "text-[var(--amber)]" : "text-[var(--dim)] opacity-0 focus:opacity-100 group-hover:opacity-100 max-lg:opacity-60"}`}
                              >
                                <Star size={15} fill={note.isFavorite ? "currentColor" : "none"} />
                              </button>
                            )}
                            {!note.trashedAt && (
                              <button
                                type="button"
                                aria-label={`Mover ${note.title.trim() || "nota"} para a lixeira`}
                                onClick={() => requestTrash(note)}
                                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--dim)] opacity-0 transition hover:bg-[var(--bg)] hover:text-[var(--danger)] focus:opacity-100 group-hover:opacity-100 max-lg:opacity-60"
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {/* Editor pane */}
          <main className={`min-w-0 flex-1 ${editorOpenMobile ? "fixed inset-0 z-50 lg:static lg:z-auto" : "hidden lg:block"}`}>
            {selectedId != null ? (
              <Editor
                key={selectedId}
                noteId={selectedId}
                notebooks={notebooks}
                allTags={state.tags.map((t) => t.name)}
                onBack={() => setEditorOpenMobile(false)}
                onToast={showToast}
                onRequestTrash={requestTrash}
                onRequestDeleteForever={requestDeleteForever}
                onDuplicated={(id) => openNote(id)}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--surface-2)] p-8 text-center">
                <NotebookPen size={44} className="text-[var(--dim)]" />
                <p className="font-serif-note text-xl font-bold">Selecione uma nota</p>
                <p className="max-w-xs text-sm text-[var(--dim)]">Escolha uma nota da lista ou crie uma nova para começar a escrever.</p>
                <button type="button" onClick={() => createFromTemplate("blank")} className="mt-1 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)]">
                  Nova nota
                </button>
              </div>
            )}
          </main>
        </>
      )}

      {/* Mobile new-note FAB */}
      {!editorOpenMobile && (
        <button
          type="button"
          aria-label="Criar nova nota"
          onClick={() => createFromTemplate("blank")}
          className="fixed bottom-safe-offset-6 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-xl transition hover:brightness-110 lg:hidden"
        >
          <Plus size={26} />
        </button>
      )}

      {toast && (
        <div role="status" className="fade-in fixed bottom-safe-offset-6 left-1/2 z-[80] w-max max-w-[92vw] -translate-x-1/2 rounded-full bg-[#1d2420] px-4 py-2.5 text-center text-sm font-medium text-white shadow-2xl dark:bg-white dark:text-[#1d2420]">
          {toast}
        </div>
      )}

      {confirm && (
        <Modal title={confirm.title} onClose={() => setConfirm(null)}>
          <p className="text-sm leading-relaxed text-[var(--dim)]">{confirm.body}</p>
          <div className="mt-5 flex gap-2">
            <button type="button" onClick={() => setConfirm(null)} className="flex-1 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-medium">
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                confirm.onConfirm();
                setConfirm(null);
              }}
              className={`flex-1 rounded-full px-4 py-2.5 text-sm font-semibold text-white ${confirm.danger ? "bg-[var(--danger)]" : "bg-[var(--accent)]"}`}
            >
              {confirm.actionLabel}
            </button>
          </div>
        </Modal>
      )}

      {notebookModal && (
        <NotebookModal
          notebook={notebookModal.notebook}
          onClose={() => setNotebookModal(null)}
          onSave={(name, color) => {
            if (notebookModal.notebook) {
              updateNotebookMutation.mutate({ id: notebookModal.notebook.id, name, color });
              if (filter.kind === "notebook" && filter.id === notebookModal.notebook.id) {
                setFilter({ kind: "notebook", id: filter.id, name });
              }
              showToast("Caderno atualizado.");
            } else {
              createNotebookMutation.mutate(
                { name, color },
                {
                  onSuccess: (data) => {
                    setFilter({ kind: "notebook", id: data.id, name });
                    setSidebarOpen(false);
                    showToast(`Caderno “${name}” criado.`);
                  },
                },
              );
            }
            setNotebookModal(null);
          }}
          onDelete={
            notebookModal.notebook
              ? () => {
                  const nb = notebookModal.notebook;
                  if (!nb) return;
                  setNotebookModal(null);
                  setConfirm({
                    title: "Excluir caderno?",
                    body: `O caderno “${nb.name}” será excluído. As ${nb.noteCount} notas dele vão para a Caixa de entrada, sem serem apagadas.`,
                    actionLabel: "Excluir caderno",
                    danger: true,
                    onConfirm: () => {
                      deleteNotebookMutation.mutate(nb.id);
                      if (filter.kind === "notebook" && filter.id === nb.id) setFilter({ kind: "inbox" });
                    },
                  });
                }
              : undefined
          }
        />
      )}

      {tagModal && (
        <TagModal
          name={tagModal}
          onClose={() => setTagModal(null)}
          onRename={(newName) => {
            renameTagMutation.mutate({ oldName: tagModal, newName });
            if (filter.kind === "tag" && filter.name === tagModal) setFilter({ kind: "tag", name: newName });
            setTagModal(null);
          }}
          onDelete={() => {
            const name = tagModal;
            setTagModal(null);
            setConfirm({
              title: "Remover tag?",
              body: `A tag “${name}” será removida de todas as notas. As notas continuam existindo.`,
              actionLabel: "Remover tag",
              danger: true,
              onConfirm: () => {
                deleteTagMutation.mutate(name);
                if (filter.kind === "tag" && filter.name === name) setFilter({ kind: "all" });
              },
            });
          }}
        />
      )}
    </div>
  );
}

function SidebarItem({
  icon,
  label,
  count,
  active,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left text-[15px] transition ${
        active ? "bg-[var(--sidebar-2)] font-semibold text-white" : "text-[var(--sidebar-text)] hover:bg-[var(--sidebar-2)]/70"
      }`}
    >
      <span className="flex w-5 flex-none items-center justify-center text-[var(--sidebar-dim)]">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && count > 0 && (
        <span className="flex-none pr-1 text-xs text-[var(--sidebar-dim)]">{count}</span>
      )}
    </button>
  );
}

function NotebookModal({
  notebook,
  onClose,
  onSave,
  onDelete,
}: {
  notebook: Notebook | null;
  onClose: () => void;
  onSave: (name: string, color: string) => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(notebook?.name ?? "");
  const [color, setColor] = useState(notebook?.color ?? NOTEBOOK_COLORS[0] ?? "#00a82d");
  const [error, setError] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Dê um nome ao caderno.");
      return;
    }
    onSave(name.trim(), color);
  }

  return (
    <Modal title={notebook ? "Editar caderno" : "Novo caderno"} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="mb-1.5 block text-sm font-medium" htmlFor="notebook-name">Nome do caderno</label>
        <input
          id="notebook-name"
          {...FIELDS.createNotebook.name}
          autoFocus
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError("");
          }}
          placeholder="Ex.: Trabalho, Estudos, Receitas…"
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[15px] outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
        />
        {error && <p role="alert" className="mt-1.5 text-sm text-[var(--danger)]">{error}</p>}
        <p className="mb-2 mt-4 text-sm font-medium">Cor</p>
        <div className="flex flex-wrap gap-2">
          {NOTEBOOK_COLORS.map((option) => (
            <button
              key={option}
              type="button"
              aria-label={`Usar cor ${option}`}
              aria-pressed={color === option}
              onClick={() => setColor(option)}
              className="flex h-10 w-10 items-center justify-center rounded-full text-white transition"
              style={{ backgroundColor: option, boxShadow: color === option ? `0 0 0 2px var(--surface-2), 0 0 0 4px ${option}` : undefined }}
            >
              {color === option && <Check size={17} />}
            </button>
          ))}
        </div>
        <div className="mt-6 flex gap-2">
          {onDelete && (
            <button type="button" onClick={onDelete} className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-medium text-[var(--danger)]">
              <Trash2 size={15} /> Excluir
            </button>
          )}
          <button type="button" onClick={onClose} className="flex-1 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-medium">
            Cancelar
          </button>
          <button type="submit" className="flex-1 rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--on-accent)]">
            {notebook ? "Salvar" : "Criar caderno"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function TagModal({
  name,
  onClose,
  onRename,
  onDelete,
}: {
  name: string;
  onClose: () => void;
  onRename: (newName: string) => void;
  onDelete: () => void;
}) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!value.trim()) {
      setError("Dê um nome à tag.");
      return;
    }
    onRename(value.trim().replace(/^#+/, ""));
  }

  return (
    <Modal title={`Tag “${name}”`} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="mb-1.5 block text-sm font-medium" htmlFor="tag-name">Nome da tag</label>
        <input
          id="tag-name"
          {...FIELDS.renameTag.newName}
          autoFocus
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError("");
          }}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[15px] outline-none focus:border-[var(--accent)]"
        />
        {error && <p role="alert" className="mt-1.5 text-sm text-[var(--danger)]">{error}</p>}
        <div className="mt-6 flex gap-2">
          <button type="button" onClick={onDelete} className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-medium text-[var(--danger)]">
            <Trash2 size={15} /> Remover
          </button>
          <button type="button" onClick={onClose} className="flex-1 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-medium">
            Cancelar
          </button>
          <button type="submit" className="flex-1 rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--on-accent)]">
            Renomear
          </button>
        </div>
      </form>
    </Modal>
  );
}
