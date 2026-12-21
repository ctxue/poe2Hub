import type { Translate } from './pobLocale';
export interface TipLine {
  text: string;
  sep?: boolean;
}
export function localizedTipLines(lines: TipLine[], t: Translate): TipLine[] {
  const output: TipLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(?:\^x[\da-f]{6}|\^\d)*Tip:/i.test(line.text)) continue;
    let text = line.text;
    if (!line.sep && !/[\u3400-\u9fff]/.test(t(text))) {
      for (let end = i + 1; end < Math.min(i + 12, lines.length) && !lines[end].sep; end++) {
        text += ' ' + lines[end].text;
        if (/[\u3400-\u9fff]/.test(t(text))) {
          output.push({ ...line, text });
          i = end;
          text = '';
          break;
        }
      }
      if (!text) continue;
    }
    output.push(line);
  }
  return output;
}
export function PobTipContent({
  lines,
  t,
  title,
}: {
  lines: TipLine[];
  t: Translate;
  title: string;
}) {
  return (
    <div className="pob-native-tip">
      {localizedTipLines(lines, t).map((line, i) => {
        if (line.sep) return <div className="normal pob-tip-separator" key={i} />;
        const text = t(line.text);
        if (!text || text === title) return null;
        const color = /\^x([\da-f]{6})/i.exec(line.text)?.[1];
        return (
          <p key={i} style={color ? { color: `#${color}` } : undefined}>
            {text}
          </p>
        );
      })}
    </div>
  );
}
