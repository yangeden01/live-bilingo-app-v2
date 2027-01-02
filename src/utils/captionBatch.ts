type Line = { id: string; text: string; combined?: boolean };
type Send = (items: Line[]) => Promise<Map<string, string>>;
export const BATCH_SIZE = 12;

// A translated marker may switch from ASCII to full-width brackets.
const marker = /[\[【［](\d{3})[\]】］]/g;

export async function translateCaptionBatch(lines: Line[], send: Send, cancelled: () => boolean) {
  if (cancelled()) return new Map<string, string>();
  if (lines.length < 2 || lines.some(line => line.text.search(marker) >= 0)) return send(lines);

  const text = lines.map(({text}, i) => '[' + String(i + 1).padStart(3, '0') + '] ' + text).join('\n');
  const singles = () => cancelled() ? new Map<string, string>() : send(lines);
  // Leave room for GET parameters. Keep oversized requests off the network.
  if (encodeURIComponent(text).length > 6000) return singles();
  const id = lines[0].id;
  const result = await send([{ id, text, combined: true }]);
  const parts = (result.get(id) || '').split(marker);
  if (parts.length !== 2 * lines.length + 1 || parts[0].trim()) return singles();

  const mapped = new Map<string, string>();
  for (const [i, line] of lines.entries()) {
    const value = parts[2 * i + 2].trim();
    if (Number(parts[2 * i + 1]) !== i + 1 || !value ||
        (/[a-z]/i.test(line.text) && !/[\u3400-\u9fff]/.test(value))) return singles();
    mapped.set(line.id, value);
  }
  return mapped;
}
