import { describe, expect, it } from 'vitest';
import { bookTools } from '../../src/tools/book.js';
import { docTools } from '../../src/tools/doc.js';
import { noteTools } from '../../src/tools/note.js';
import { tocTools } from '../../src/tools/toc.js';

const tools = { ...bookTools, ...docTools, ...noteTools, ...tocTools };

describe('tool input validation', () => {
  it.each([-1, 0, 1.5])('rejects invalid numeric IDs: %s', (id) => {
    for (const name of ['yuque_get_book', 'yuque_get_toc', 'yuque_list_docs'] as const) {
      expect(tools[name].inputSchema.safeParse({ repo_id: id }).success).toBe(false);
    }
    expect(docTools.yuque_get_doc.inputSchema.safeParse({ repo_id: 1, doc_id: id }).success).toBe(
      false
    );
    expect(noteTools.yuque_get_note.inputSchema.safeParse({ note_id: id }).success).toBe(false);
    expect(
      noteTools.yuque_update_note.inputSchema.safeParse({ note_id: id, body: 'x' }).success
    ).toBe(false);
  });

  it('rejects unsupported create-document formats', () => {
    expect(
      docTools.yuque_create_doc.inputSchema.safeParse({ repo_id: 1, title: 'x', format: 'pdf' })
        .success
    ).toBe(false);
  });

  it.each([-1, 0.5, 2])('rejects invalid visibility: %s', (value) => {
    expect(
      bookTools.yuque_create_book.inputSchema.safeParse({
        login: 'user',
        name: 'x',
        slug: 'x',
        public: value,
      }).success
    ).toBe(false);
    expect(
      bookTools.yuque_update_book.inputSchema.safeParse({ repo_id: 1, public: value }).success
    ).toBe(false);
    expect(
      docTools.yuque_create_doc.inputSchema.safeParse({ repo_id: 1, title: 'x', public: value })
        .success
    ).toBe(false);
    expect(
      docTools.yuque_update_doc.inputSchema.safeParse({ repo_id: 1, doc_id: 2, public: value })
        .success
    ).toBe(false);
  });

  it.each([-1, 0, 1.5])('rejects invalid note pagination: %s', (value) => {
    for (const field of ['page', 'limit']) {
      expect(noteTools.yuque_list_notes.inputSchema.safeParse({ [field]: value }).success).toBe(
        false
      );
    }
  });

  it('rejects unsupported note status', () => {
    expect(noteTools.yuque_list_notes.inputSchema.safeParse({ status: 1 }).success).toBe(false);
  });

  it('keeps valid namespaces, slugs, formats, visibility and note status supported', () => {
    expect(
      docTools.yuque_get_doc.inputSchema.safeParse({ repo_id: 'user/book', doc_id: 'slug' }).success
    ).toBe(true);
    for (const format of ['markdown', 'lake', 'html']) {
      expect(
        docTools.yuque_create_doc.inputSchema.safeParse({ repo_id: 1, title: 'x', format }).success
      ).toBe(true);
    }
    for (const publicValue of [0, 1]) {
      expect(
        bookTools.yuque_update_book.inputSchema.safeParse({ repo_id: 1, public: publicValue })
          .success
      ).toBe(true);
    }
    for (const status of [0, 9]) {
      expect(
        noteTools.yuque_list_notes.inputSchema.safeParse({ status, page: 1, limit: 20 }).success
      ).toBe(true);
    }
  });
});
