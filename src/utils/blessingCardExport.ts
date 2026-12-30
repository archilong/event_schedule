import { Capacitor, registerPlugin } from "@capacitor/core";
import type { BlessingKind, BlessingVisualTheme } from "./blessings";

const EventScheduleNative = registerPlugin<{
  saveBlessingCardImage: (options: { dataUrl: string; fileName: string }) => Promise<{ saved?: boolean; location?: string }>;
}>("EventScheduleNative");

export interface BlessingCardExportInput {
  kind: BlessingKind;
  name: string;
  dateLabel: string;
  text: string;
  charCount: number;
  visual: BlessingVisualTheme;
  subtitle?: string;
}

function gradientColors(gradient: string, fallback: string): [string, string] {
  const hexes = gradient.match(/#[0-9a-fA-F]{6}/g) ?? [];
  if (hexes.length >= 2) return [hexes[0]!, hexes[hexes.length - 1]!];
  return [fallback, fallback];
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  const paragraphs = text.split(/\r?\n/);
  for (const paragraph of paragraphs) {
    if (!paragraph.trim()) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const ch of paragraph) {
      const test = current + ch;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = ch;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function renderBlessingCardPngDataUrl(input: BlessingCardExportInput): string {
  const width = 1080;
  const height = 1520;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前环境不支持图片绘制");

  const { visual } = input;
  const fontFamily = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  const serifFamily = '"Songti SC", "STSong", "SimSun", Georgia, serif';

  // Card background gradient
  const [c1, c2] = gradientColors(visual.gradient, "#fff5f5");
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, c1);
  bg.addColorStop(1, c2);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Decorative soft circles matching pattern vibe
  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = visual.accent;
  ctx.beginPath(); ctx.arc(120, 160, 44, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(width - 110, 260, 30, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(width - 130, height - 180, 56, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(130, height - 160, 26, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  // Outer border
  ctx.strokeStyle = hexToRgba(visual.accent, 0.28);
  ctx.lineWidth = 3;
  roundRectPath(ctx, 44, 44, width - 88, height - 88, 44);
  ctx.stroke();

  // Kicker
  ctx.fillStyle = visual.accent;
  ctx.font = `bold 28px ${fontFamily}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(visual.kicker.toUpperCase(), 96, 138);

  // Symbol & Heading
  ctx.textAlign = "center";
  ctx.font = '96px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  ctx.fillText(visual.symbol, width / 2, 290);
  ctx.fillStyle = visual.ink;
  ctx.font = `bold 76px ${serifFamily}`;
  const heading = visual.heading.length > 12 ? visual.heading.slice(0, 12) : visual.heading;
  ctx.fillText(heading, width / 2, 405);

  if (input.subtitle) {
    ctx.fillStyle = visual.softInk;
    ctx.font = `32px ${fontFamily}`;
    ctx.fillText(input.subtitle, width / 2, 465);
  }

  // Divider
  ctx.fillStyle = hexToRgba(visual.accent, 0.22);
  ctx.fillRect(width / 2 - 140, 510, 280, 3);

  // Body text
  ctx.fillStyle = visual.ink;
  ctx.textAlign = "left";
  const bodyFontSize = input.text.length > 130 ? 36 : input.text.length > 80 ? 40 : 44;
  ctx.font = `${bodyFontSize}px ${fontFamily}`;
  const lines = wrapText(ctx, input.text.trim(), width - 220);
  const lineHeight = Math.round(bodyFontSize * 1.72);
  let y = 615;
  for (const line of lines.slice(0, 20)) {
    if (y > height - 250) break;
    ctx.fillText(line, 110, y);
    y += lineHeight;
  }

  // Footer
  ctx.strokeStyle = hexToRgba(visual.accent, 0.16);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(96, height - 165);
  ctx.lineTo(width - 96, height - 165);
  ctx.stroke();

  ctx.fillStyle = visual.softInk;
  ctx.font = `26px ${fontFamily}`;
  ctx.textAlign = "left";
  ctx.fillText(`${input.dateLabel} · ${input.charCount} 字`, 96, height - 112);
  ctx.textAlign = "right";
  ctx.fillText("事件管家", width - 190, height - 112);

  // Red seal
  const [s1, s2] = gradientColors(visual.sealBg, visual.accent);
  const seal = ctx.createLinearGradient(width - 168, height - 148, width - 96, height - 76);
  seal.addColorStop(0, s1);
  seal.addColorStop(1, s2);
  ctx.fillStyle = seal;
  roundRectPath(ctx, width - 158, height - 150, 62, 62, 14);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = `bold 36px ${serifFamily}`;
  ctx.textAlign = "center";
  ctx.fillText("福", width - 127, height - 106);

  return canvas.toDataURL("image/png");
}

export async function saveBlessingCardImage(
  dataUrl: string,
  fileName: string,
): Promise<{ mode: "album" | "download"; location?: string }> {
  const safeFileName = fileName.replace(/[\\/:*?"<>|]/g, "_") + ".png";
  if (Capacitor.isNativePlatform()) {
    const result = await EventScheduleNative.saveBlessingCardImage({
      dataUrl,
      fileName: safeFileName,
    });
    if (!result?.saved) throw new Error("保存到相册失败，请检查存储权限");
    return { mode: "album", location: result.location };
  }
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = safeFileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  return { mode: "download" };
}
