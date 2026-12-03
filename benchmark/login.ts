/** One-time sign-in for the Computer Use setup. Opens a browser; sign in to Anypoint, then close the window. */
import { chromium } from "playwright";
import { PROFILE_DIR, START_URL, VIEWPORT } from "./src/setup-computer.js";

const context = await chromium.launchPersistentContext(PROFILE_DIR, { viewport: VIEWPORT, headless: false });
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(START_URL);
console.log("Sign in to Anypoint (use a read-only user), then close the browser window.");
await new Promise<void>((resolve) => context.on("close", () => resolve()));
console.log("Saved. You can now run: npm run bench -- --setups computer-use");
