import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq, inArray } from "drizzle-orm";
import * as schema from "./schema";

const notebookSchema = z.object({
  id: z.number(),
  name: z.string(),
  color: z.string(),
  noteCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const noteSummarySchema = z.object({
  id: z.number(),
  notebookId: z.number().nullable(),
  title: z.string(),
  snippet: z.string(),
  contentText: z.string(),
  tags: z.array(z.string()),
  isFavorite: z.boolean(),
  isPinned: z.boolean(),
  reminderAt: z.string().nullable(),
  trashedAt: z.string().nullable(),
  attachmentCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const attachmentSchema = z.object({
  id: z.number(),
  filename: z.string(),
  contentType: z.string(),
  sizeBytes: z.number(),
  url: z.string(),
  isImage: z.boolean(),
  createdAt: z.string(),
});

function sanitizeHtml(html: string): string {
  return html
    .replace(/<\s*(script|iframe|object|embed|form|link|meta|base)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(script|iframe|object|embed|form|link|meta|base)[^>]*\/?>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, "$1=$2#$2");
}

function cleanTag(name: string): string {
  return name.trim().replace(/^#+/, "").replace(/\s+/g, " ").slice(0, 60);
}

async function setNoteTags(ctx: Ctx, noteId: number, tagNames: string[]) {
  const db = ctx.db<typeof schema>();
  const cleaned = [...new Map(tagNames.map((t) => [cleanTag(t).toLowerCase(), cleanTag(t)])).values()].filter(Boolean);
  await db.delete(schema.noteTags).where(eq(schema.noteTags.noteId, noteId));
  for (const name of cleaned) {
    const existing = await db.select().from(schema.tags).where(eq(schema.tags.name, name)).limit(1);
    let tagId = existing[0]?.id;
    if (!tagId) {
      const [inserted] = await db.insert(schema.tags).values({ name }).returning();
      tagId = inserted?.id;
    }
    if (tagId) {
      await db.insert(schema.noteTags).values({ noteId, tagId }).onConflictDoNothing();
    }
  }
}

async function deleteNoteRows(ctx: Ctx, noteIds: number[]) {
  if (noteIds.length === 0) return;
  const db = ctx.db<typeof schema>();
  const atts = await db.select().from(schema.attachments).where(inArray(schema.attachments.noteId, noteIds));
  for (const att of atts) {
    await ctx.blobs.delete(att.blobKey).catch(() => undefined);
  }
  await db.delete(schema.attachments).where(inArray(schema.attachments.noteId, noteIds));
  await db.delete(schema.noteTags).where(inArray(schema.noteTags.noteId, noteIds));
  await db.delete(schema.notes).where(inArray(schema.notes.id, noteIds));
}

export const Actions = {
  getState: defineAction({
    description: "Retorna cadernos, notas (resumos), tags e o bloco de rascunho do usuário.",
    request: z.object({}),
    response: z.object({
      notebooks: z.array(notebookSchema),
      notes: z.array(noteSummarySchema),
      tags: z.array(z.object({ name: z.string(), noteCount: z.number() })),
      scratchpad: z.string(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const [notebookRows, noteRows, tagRows, linkRows, attRows, scratchRows] = await Promise.all([
        db.select().from(schema.notebooks).orderBy(asc(schema.notebooks.name)),
        db.select().from(schema.notes).orderBy(desc(schema.notes.updatedAt)).limit(1000),
        db.select().from(schema.tags).orderBy(asc(schema.tags.name)),
        db.select().from(schema.noteTags),
        db.select({ id: schema.attachments.id, noteId: schema.attachments.noteId }).from(schema.attachments),
        db.select().from(schema.settings).where(eq(schema.settings.key, "scratchpad")).limit(1),
      ]);
      const tagNameById = new Map(tagRows.map((t) => [t.id, t.name]));
      const activeNoteIds = new Set(noteRows.filter((n) => !n.trashedAt).map((n) => n.id));
      const tagsByNote = new Map<number, string[]>();
      const tagCounts = new Map<string, number>();
      for (const link of linkRows) {
        const name = tagNameById.get(link.tagId);
        if (!name) continue;
        const list = tagsByNote.get(link.noteId) ?? [];
        list.push(name);
        tagsByNote.set(link.noteId, list);
        if (activeNoteIds.has(link.noteId)) tagCounts.set(name, (tagCounts.get(name) ?? 0) + 1);
      }
      const attCounts = new Map<number, number>();
      for (const att of attRows) attCounts.set(att.noteId, (attCounts.get(att.noteId) ?? 0) + 1);
      const notebookCounts = new Map<number, number>();
      for (const note of noteRows) {
        if (!note.trashedAt && note.notebookId != null) {
          notebookCounts.set(note.notebookId, (notebookCounts.get(note.notebookId) ?? 0) + 1);
        }
      }
      return {
        notebooks: notebookRows.map((nb) => ({
          id: nb.id,
          name: nb.name,
          color: nb.color,
          noteCount: notebookCounts.get(nb.id) ?? 0,
          createdAt: nb.createdAt.toISOString(),
          updatedAt: nb.updatedAt.toISOString(),
        })),
        notes: noteRows.map((note) => ({
          id: note.id,
          notebookId: note.notebookId,
          title: note.title,
          snippet: note.contentText.replace(/\s+/g, " ").trim().slice(0, 220),
          contentText: note.contentText.slice(0, 20000),
          tags: (tagsByNote.get(note.id) ?? []).sort((a, b) => a.localeCompare(b, "pt-BR")),
          isFavorite: note.isFavorite,
          isPinned: note.isPinned,
          reminderAt: note.reminderAt ? note.reminderAt.toISOString() : null,
          trashedAt: note.trashedAt ? note.trashedAt.toISOString() : null,
          attachmentCount: attCounts.get(note.id) ?? 0,
          createdAt: note.createdAt.toISOString(),
          updatedAt: note.updatedAt.toISOString(),
        })),
        tags: tagRows
          .map((t) => ({ name: t.name, noteCount: tagCounts.get(t.name) ?? 0 }))
          .filter((t) => t.noteCount > 0),
        scratchpad: scratchRows[0]?.value ?? "",
      };
    },
  }),

  getNote: defineAction({
    description: "Retorna o conteúdo completo de uma nota, com seus anexos.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      note: z
        .object({
          id: z.number(),
          notebookId: z.number().nullable(),
          title: z.string(),
          contentHtml: z.string(),
          contentText: z.string(),
          tags: z.array(z.string()),
          isFavorite: z.boolean(),
          isPinned: z.boolean(),
          reminderAt: z.string().nullable(),
          trashedAt: z.string().nullable(),
          createdAt: z.string(),
          updatedAt: z.string(),
          attachments: z.array(attachmentSchema),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [note] = await db.select().from(schema.notes).where(eq(schema.notes.id, args.id)).limit(1);
      if (!note) return { note: null };
      const links = await db.select().from(schema.noteTags).where(eq(schema.noteTags.noteId, note.id));
      const tagRows = links.length
        ? await db.select().from(schema.tags).where(inArray(schema.tags.id, links.map((l) => l.tagId)))
        : [];
      const attRows = await db
        .select()
        .from(schema.attachments)
        .where(eq(schema.attachments.noteId, note.id))
        .orderBy(asc(schema.attachments.id));
      const attachments = await Promise.all(
        attRows.map(async (att) => ({
          id: att.id,
          filename: att.filename,
          contentType: att.contentType,
          sizeBytes: att.sizeBytes,
          url: await ctx.blobs.getUrl(att.blobKey),
          isImage: att.contentType.startsWith("image/"),
          createdAt: att.createdAt.toISOString(),
        })),
      );
      return {
        note: {
          id: note.id,
          notebookId: note.notebookId,
          title: note.title,
          contentHtml: note.contentHtml,
          contentText: note.contentText,
          tags: tagRows.map((t) => t.name).sort((a, b) => a.localeCompare(b, "pt-BR")),
          isFavorite: note.isFavorite,
          isPinned: note.isPinned,
          reminderAt: note.reminderAt ? note.reminderAt.toISOString() : null,
          trashedAt: note.trashedAt ? note.trashedAt.toISOString() : null,
          createdAt: note.createdAt.toISOString(),
          updatedAt: note.updatedAt.toISOString(),
          attachments,
        },
      };
    },
  }),

  createNotebook: defineAction({
    description: "Cria um novo caderno com nome e cor.",
    request: z.object({
      name: z.string().trim().min(1, "Dê um nome ao caderno.").max(80),
      color: z.string().max(20).default("#00a82d"),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.notebooks)
        .values({ name: args.name, color: args.color })
        .returning();
      if (!inserted) throw new Error("Não foi possível criar o caderno.");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  updateNotebook: defineAction({
    description: "Renomeia um caderno e/ou muda sua cor.",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1, "Dê um nome ao caderno.").max(80),
      color: z.string().max(20),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.notebooks)
        .set({ name: args.name, color: args.color, updatedAt: new Date() })
        .where(eq(schema.notebooks.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteNotebook: defineAction({
    description: "Exclui um caderno; as notas dele vão para a Caixa de entrada.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.update(schema.notes).set({ notebookId: null }).where(eq(schema.notes.notebookId, args.id));
      await db.delete(schema.notebooks).where(eq(schema.notebooks.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  createNote: defineAction({
    description: "Cria uma nota nova, opcionalmente dentro de um caderno e com conteúdo inicial de modelo.",
    request: z.object({
      notebookId: z.number().int().positive().nullable().default(null),
      title: z.string().max(300).default(""),
      contentHtml: z.string().max(500000).default(""),
      contentText: z.string().max(200000).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.notes)
        .values({
          notebookId: args.notebookId,
          title: args.title,
          contentHtml: sanitizeHtml(args.contentHtml),
          contentText: args.contentText,
        })
        .returning();
      if (!inserted) throw new Error("Não foi possível criar a nota.");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  updateNote: defineAction({
    description:
      "Atualiza campos de uma nota: título, conteúdo, caderno, tags, favorito, fixada e lembrete.",
    request: z.object({
      id: z.number().int().positive(),
      title: z.string().max(300).optional(),
      contentHtml: z.string().max(500000).optional(),
      contentText: z.string().max(200000).optional(),
      notebookId: z.number().int().positive().nullable().optional(),
      tags: z.array(z.string().max(60)).max(30).optional(),
      isFavorite: z.boolean().optional(),
      isPinned: z.boolean().optional(),
      reminderAt: z.string().nullable().optional(),
    }),
    response: z.object({ ok: z.boolean(), updatedAt: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const patch: Partial<typeof schema.notes.$inferInsert> = { updatedAt: now };
      if (args.title !== undefined) patch.title = args.title;
      if (args.contentHtml !== undefined) patch.contentHtml = sanitizeHtml(args.contentHtml);
      if (args.contentText !== undefined) patch.contentText = args.contentText;
      if (args.notebookId !== undefined) patch.notebookId = args.notebookId;
      if (args.isFavorite !== undefined) patch.isFavorite = args.isFavorite;
      if (args.isPinned !== undefined) patch.isPinned = args.isPinned;
      if (args.reminderAt !== undefined) {
        patch.reminderAt = args.reminderAt ? new Date(args.reminderAt) : null;
      }
      await db.update(schema.notes).set(patch).where(eq(schema.notes.id, args.id));
      if (args.tags !== undefined) await setNoteTags(ctx, args.id, args.tags);
      ctx.invalidateQueries();
      return { ok: true, updatedAt: now.toISOString() };
    },
  }),

  duplicateNote: defineAction({
    description: "Duplica uma nota, incluindo suas tags.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [note] = await db.select().from(schema.notes).where(eq(schema.notes.id, args.id)).limit(1);
      if (!note) throw new Error("Nota não encontrada.");
      const [inserted] = await db
        .insert(schema.notes)
        .values({
          notebookId: note.notebookId,
          title: note.title ? `${note.title} (cópia)` : "Nota sem título (cópia)",
          contentHtml: note.contentHtml,
          contentText: note.contentText,
          isFavorite: note.isFavorite,
          isPinned: false,
          reminderAt: null,
        })
        .returning();
      if (!inserted) throw new Error("Não foi possível duplicar a nota.");
      const links = await db.select().from(schema.noteTags).where(eq(schema.noteTags.noteId, note.id));
      for (const link of links) {
        await db.insert(schema.noteTags).values({ noteId: inserted.id, tagId: link.tagId }).onConflictDoNothing();
      }
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  trashNote: defineAction({
    description: "Move uma nota para a lixeira.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.notes)
        .set({ trashedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.notes.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  restoreNote: defineAction({
    description: "Restaura uma nota da lixeira.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.notes)
        .set({ trashedAt: null, updatedAt: new Date() })
        .where(eq(schema.notes.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteNoteForever: defineAction({
    description: "Exclui uma nota definitivamente, com seus anexos.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await deleteNoteRows(ctx, [args.id]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  emptyTrash: defineAction({
    description: "Esvazia a lixeira, excluindo todas as notas nela definitivamente.",
    request: z.object({}),
    response: z.object({ ok: z.boolean(), deleted: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select({ id: schema.notes.id, trashedAt: schema.notes.trashedAt }).from(schema.notes);
      const ids = rows.filter((r) => r.trashedAt).map((r) => r.id);
      await deleteNoteRows(ctx, ids);
      ctx.invalidateQueries();
      return { ok: true, deleted: ids.length };
    },
  }),

  uploadAttachment: defineAction({
    description: "Anexa um arquivo ou imagem a uma nota.",
    request: z.object({
      noteId: z.number().int().positive(),
      filename: z.string().min(1).max(200),
      contentType: z.string().min(1).max(120),
      dataBase64: z.string().min(1).max(11000000),
    }),
    response: z.object({ attachment: attachmentSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const bytes = Buffer.from(args.dataBase64, "base64");
      if (bytes.length > 8 * 1024 * 1024) {
        throw new Error("Arquivo muito grande. O limite é 8 MB por anexo.");
      }
      const safeName = args.filename.replace(/[^\w.\-]+/g, "_").slice(0, 120) || "anexo";
      const key = `notes/${args.noteId}/${Date.now()}-${safeName}`;
      await ctx.blobs.put(key, bytes, { contentType: args.contentType });
      const [inserted] = await db
        .insert(schema.attachments)
        .values({
          noteId: args.noteId,
          blobKey: key,
          filename: args.filename,
          contentType: args.contentType,
          sizeBytes: bytes.length,
        })
        .returning();
      if (!inserted) throw new Error("Não foi possível salvar o anexo.");
      await db.update(schema.notes).set({ updatedAt: new Date() }).where(eq(schema.notes.id, args.noteId));
      ctx.invalidateQueries();
      return {
        attachment: {
          id: inserted.id,
          filename: inserted.filename,
          contentType: inserted.contentType,
          sizeBytes: inserted.sizeBytes,
          url: await ctx.blobs.getUrl(key),
          isImage: inserted.contentType.startsWith("image/"),
          createdAt: inserted.createdAt.toISOString(),
        },
      };
    },
  }),

  deleteAttachment: defineAction({
    description: "Remove um anexo de uma nota.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [att] = await db.select().from(schema.attachments).where(eq(schema.attachments.id, args.id)).limit(1);
      if (att) {
        await ctx.blobs.delete(att.blobKey).catch(() => undefined);
        await db.delete(schema.attachments).where(eq(schema.attachments.id, args.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  renameTag: defineAction({
    description: "Renomeia uma tag em todas as notas.",
    request: z.object({
      oldName: z.string().min(1).max(60),
      newName: z.string().trim().min(1, "Dê um nome à tag.").max(60),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [tag] = await db.select().from(schema.tags).where(eq(schema.tags.name, args.oldName)).limit(1);
      if (!tag) return { ok: true };
      const name = cleanTag(args.newName);
      const [clash] = await db.select().from(schema.tags).where(eq(schema.tags.name, name)).limit(1);
      if (clash && clash.id !== tag.id) {
        const links = await db.select().from(schema.noteTags).where(eq(schema.noteTags.tagId, tag.id));
        for (const link of links) {
          await db
            .insert(schema.noteTags)
            .values({ noteId: link.noteId, tagId: clash.id })
            .onConflictDoNothing();
        }
        await db.delete(schema.noteTags).where(eq(schema.noteTags.tagId, tag.id));
        await db.delete(schema.tags).where(eq(schema.tags.id, tag.id));
      } else {
        await db.update(schema.tags).set({ name }).where(eq(schema.tags.id, tag.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteTag: defineAction({
    description: "Remove uma tag de todas as notas.",
    request: z.object({ name: z.string().min(1).max(60) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [tag] = await db.select().from(schema.tags).where(eq(schema.tags.name, args.name)).limit(1);
      if (tag) {
        await db.delete(schema.noteTags).where(eq(schema.noteTags.tagId, tag.id));
        await db.delete(schema.tags).where(eq(schema.tags.id, tag.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveScratchpad: defineAction({
    description: "Salva o texto do bloco de rascunho da tela inicial.",
    request: z.object({ text: z.string().max(20000) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.settings)
        .values({ key: "scratchpad", value: args.text })
        .onConflictDoUpdate({ target: schema.settings.key, set: { value: args.text } });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
