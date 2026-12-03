/**
 * Setup 3: Claude Computer Use on the Anypoint web console.
 * The "computer" is a Playwright Chromium window signed in to Anypoint
 * (run `npm run login` once). Claude sees screenshots and clicks and types.
 *
 * Computer use is not read-only by construction. Sign in with a
 * read-only Anypoint user for this setup.
 */
import Anthropic from "@anthropic-ai/sdk";
import { fileURLToPath } from "node:url";
import type { Toolbox } from "./agent.js";


export const PROFILE_DIR = fileURLToPath(new URL("../.browser-profile", import.meta.url));
export const VIEWPORT = { width: 1280, height: 800 };
export const START_URL = (process.env.ANYPOINT_BASE_URL ?? "https://anypoint.mulesoft.com").replace(/\/+$/, "") + "/home/";

const KEY_NAMES: Record<string, string> = {
  return: "Enter", enter: "Enter", kp_enter: "Enter", tab: "Tab", escape: "Escape", esc: "Escape",
  backspace: "Backspace", delete: "Delete", space: "Space", up: "ArrowUp", down: "ArrowDown",
  left: "ArrowLeft", right: "ArrowRight", page_up: "PageUp", page_down: "PageDown", prior: "PageUp",
  next: "PageDown", home: "Home", end: "End", ctrl: "Control", control: "Control", alt: "Alt",
  shift: "Shift", super: "Meta", cmd: "Meta", meta: "Meta",
};

/** "ctrl+shift+a" -> "Control+Shift+a" */
export function toPlaywrightKeys(combo: string): string {
  return combo
    .split("+")
    .map((k) => KEY_NAMES[k.trim().toLowerCase()] ?? (k.trim().length === 1 ? k.trim() : k.trim().replace(/^f(\d+)$/i, "F$1")))
    .join("+");
}

interface Input {
  coordinate?: [number, number];
  start_coordinate?: [number, number];
  region?: [number, number, number, number];
  text?: string;
  scroll_direction?: "up" | "down" | "left" | "right";
  scroll_amount?: number;
  duration?: number;
  repeat?: number;
}

export async function computerToolbox(): Promise<Toolbox> {
  const { chromium } = await import("playwright");
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    viewport: VIEWPORT,
    headless: process.env.BENCH_HEADED !== "1",
  });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(START_URL, { waitUntil: "domcontentloaded" });
  let cursor: [number, number] = [0, 0];

  const image = async (clip?: { x: number; y: number; width: number; height: number }): Promise<Anthropic.Beta.BetaImageBlockParam> => ({
    type: "image",
    source: { type: "base64", media_type: "image/png", data: (await page.screenshot({ clip })).toString("base64") },
  });

  const withModifiers = async (mods: string | undefined, fn: () => Promise<void>) => {
    const keys = mods ? toPlaywrightKeys(mods).split("+") : [];
    for (const k of keys) await page.keyboard.down(k);
    try {
      await fn();
    } finally {
      for (const k of keys.reverse()) await page.keyboard.up(k);
    }
  };

  const click = async (input: Input, button: "left" | "right" | "middle", clickCount: number) => {
    if (input.coordinate) cursor = input.coordinate;
    await withModifiers(input.text, () => page.mouse.click(cursor[0], cursor[1], { button, clickCount }));
  };

  async function act(name: string, input: Input): Promise<Anthropic.Beta.BetaToolResultBlockParam["content"]> {
    switch (name) {
      case "screenshot":
        return [await image()];
      case "zoom": {
        const [x0, y0, x1, y1] = input.region ?? [0, 0, VIEWPORT.width, VIEWPORT.height];
        return [await image({ x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) })];
      }
      case "left_click":
        await click(input, "left", 1);
        break;
      case "right_click":
        await click(input, "right", 1);
        break;
      case "middle_click":
        await click(input, "middle", 1);
        break;
      case "double_click":
        await click(input, "left", 2);
        break;
      case "triple_click":
        await click(input, "left", 3);
        break;
      case "left_click_drag": {
        const [sx, sy] = input.start_coordinate ?? cursor;
        const [ex, ey] = input.coordinate ?? cursor;
        await withModifiers(input.text, async () => {
          await page.mouse.move(sx, sy);
          await page.mouse.down();
          await page.mouse.move(ex, ey, { steps: 10 });
          await page.mouse.up();
        });
        cursor = [ex, ey];
        break;
      }
      case "mouse_move":
        if (input.coordinate) cursor = input.coordinate;
        await page.mouse.move(cursor[0], cursor[1]);
        break;
      case "left_mouse_down":
        await page.mouse.down();
        break;
      case "left_mouse_up":
        await page.mouse.up();
        break;
      case "cursor_position":
        return `X=${cursor[0]},Y=${cursor[1]}`;
      case "scroll": {
        if (input.coordinate) cursor = input.coordinate;
        const px = (input.scroll_amount ?? 3) * 100;
        const dir = input.scroll_direction ?? "down";
        await page.mouse.move(cursor[0], cursor[1]);
        await withModifiers(input.text, () =>
          page.mouse.wheel(dir === "left" ? -px : dir === "right" ? px : 0, dir === "up" ? -px : dir === "down" ? px : 0),
        );
        break;
      }
      case "type":
        await page.keyboard.type(input.text ?? "");
        break;
      case "key":
        for (let i = 0; i < Math.min(100, Math.max(1, input.repeat ?? 1)); i++) await page.keyboard.press(toPlaywrightKeys(input.text ?? ""));
        break;
      case "hold_key": {
        const keys = toPlaywrightKeys(input.text ?? "").split("+");
        for (const k of keys) await page.keyboard.down(k);
        await page.waitForTimeout(Math.min(300, input.duration ?? 1) * 1000);
        for (const k of keys.reverse()) await page.keyboard.up(k);
        break;
      }
      case "wait":
        await page.waitForTimeout(Math.min(300, input.duration ?? 1) * 1000);
        break;
      default:
        throw new Error(`Unknown computer action: ${name}`);
    }
    return "OK";
  }

  return {
    tools: [{ type: "computer_toolset_20260801" }],
    systemNote: `A ${VIEWPORT.width}x${VIEWPORT.height} browser window is open on the Anypoint Platform web console, already signed in. It is your only tool. Take a screenshot first.`,
    async call(block) {
      const content = await act(block.name, (block.input ?? {}) as Input);
      // Every result for a toolset member must echo toolset_name.
      return { type: "tool_result", tool_use_id: block.id, toolset_name: "computer", content };
    },
    close: () => context.close(),
  };
}
