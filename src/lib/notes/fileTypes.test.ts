import { describe, expect, it } from 'vitest';
import { isUploadableNote, NOTE_UPLOAD_ACCEPT, validateNoteFile } from './fileTypes';

const text = Buffer.from('Lecture 3: limits and continuity.\nf(x) -> L as x -> a\n');

function verdictFor(buffer: Buffer, mime: string, name: string) {
  const verdict = validateNoteFile(buffer, mime, name);
  if (!verdict.ok) throw new Error(verdict.reason);
  return verdict;
}

describe('note upload policy', () => {
  it('accepts .txt notes', () => {
    expect(isUploadableNote(verdictFor(text, 'text/plain', 'notes.txt'))).toBe(true);
  });

  it('refuses other text extensions the sniffer also files as text/plain', () => {
    expect(isUploadableNote(verdictFor(text, 'text/markdown', 'notes.md'))).toBe(false);
    expect(isUploadableNote(verdictFor(text, 'text/csv', 'notes.csv'))).toBe(false);
  });

  it('accepts PDF by bytes', () => {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(400, 0x20)]);
    expect(isUploadableNote(verdictFor(pdf, 'application/pdf', 'notes.pdf'))).toBe(true);
  });

  it('lists every allowed extension in the file picker filter', () => {
    for (const ext of ['.pdf', '.doc', '.docx', '.txt']) expect(NOTE_UPLOAD_ACCEPT).toContain(ext);
  });
});
