import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Exercise the Git producer without reading the user's repository, identity or hooks.
export function projectHistoryEvents() {
  const dir = mkdtempSync(join(tmpdir(), "epoch-history-"));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
      /^(PATH|PATHEXT|SystemRoot|WINDIR|TEMP|TMP|TMPDIR)$/i.test(name)));
    const empty = join(dir, "empty");
    mkdirSync(empty);
    const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=" + empty, ...args], {
      cwd: dir, windowsHide: true, encoding: "utf8", timeout: 15000, env: {
        ...env, HOME: dir, XDG_CONFIG_HOME: empty, GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: join(empty, "config"), GIT_TERMINAL_PROMPT: "0",
        GIT_AUTHOR_NAME: "Estuary fixture", GIT_COMMITTER_NAME: "Estuary fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
      },
    });
    git("init", "-q", "--initial-branch=main", "--template=" + empty);
    for (const [year, title, body] of [
      [2018, "Design the estuary probe", "Draft the first salinity sensor layout."],
      [2020, "Calibrate the probe", "Compare readings with reference solutions."],
      [2023, "Publish field observations", "Document tidal variation at the test station."],
    ]) {
      const date = year + "-05-01T12:00:00Z";
      env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = date;
      git("commit", "--quiet", "--allow-empty", "-m", title, "-m", body);
    }
    const events = git("log", "--reverse", "--format=%aI%x00%s%x00%b%x00%H")
      .trim().split(/\r?\n(?=\d{4}-\d\d-\d\dT)/).map(record => {
        const [date, title, body, sha] = record.split("\0");
        if (!/^[a-f0-9]{40,64}$/.test(sha) || !title || !body) throw new Error("Incomplete Git event");
        return { title, year: Number(date.slice(0, 4)), description: body.trim() + " (" + sha + ")" };
      });
    if (events.length !== 3) throw new Error("Incomplete fixture history");
    return { title: "Estuary instrument project history", description: "Fictional Git history for import testing.", events };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
