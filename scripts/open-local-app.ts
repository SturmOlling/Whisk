// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off extendsNativeError:off - A small synchronous local launcher around macOS tools; it has no Effect runtime.
// Opens the Whisk desktop app built from this checkout, so the copy in
// ~/Applications always matches the code agents just committed.
//
//   vp run app:local            build if needed, install, and open
//   vp run app:local --rebuild  build again even if this commit was built
//
// Builds land in release/local-<commit>. A checkout with uncommitted changes
// builds release/local-<commit>-dirty, again on every run. A running Whisk is
// asked to quit like Cmd+Q and is never forced, so it can finish saving.
// The install is swapped in whole, and the two newest older builds are kept.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { APP_ID, APP_NAME } from "@t3tools/shared/appIdentity";

const QUIT_TIMEOUT_MS = 30_000;
const KEPT_OLDER_BUILDS = 2;

const repoRoot = NodePath.dirname(import.meta.dirname);
const releaseDir = NodePath.join(repoRoot, "release");
const installDir = NodePath.join(NodeOS.homedir(), "Applications");
const installedApp = NodePath.join(installDir, `${APP_NAME}.app`);
// Beside the app, not inside it, so the bundle's code signature stays intact.
const installedMarker = NodePath.join(installDir, `.${APP_NAME}.app.build`);
const installLock = NodePath.join(installDir, `.${APP_NAME}.app.lock`);

const log = (message: string) => console.log(`[app:local] ${message}`);

class LauncherError extends Error {}

function run(command: string, args: ReadonlyArray<string>, options: { cwd?: string } = {}) {
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    encoding: "utf8",
  });
  return { ok: result.status === 0, stdout: result.stdout?.trim() ?? "" };
}

function output(command: string, args: ReadonlyArray<string>) {
  const result = run(command, args);
  if (!result.ok) throw new LauncherError(`${command} ${args.join(" ")} failed.`);
  return result.stdout;
}

function buildName() {
  const commit = output("git", ["rev-parse", "--short=10", "HEAD"]);
  const dirty = output("git", ["status", "--porcelain", "--untracked-files=no"]) !== "";
  return { name: `local-${commit}${dirty ? "-dirty" : ""}`, dirty };
}

// Some Command Line Tools installs leave a stray include/c++/v1 that hides the
// SDK's C++ headers, which breaks native modules. Point the compiler at the SDK.
function nativeBuildEnv(): NodeJS.ProcessEnv {
  const probe = NodeChildProcess.spawnSync("clang++", ["-x", "c++", "-fsyntax-only", "-"], {
    input: "#include <functional>\n",
    encoding: "utf8",
  });
  if (probe.status === 0) return process.env;
  const sdkHeaders = NodePath.join(output("xcrun", ["--show-sdk-path"]), "usr/include/c++/v1");
  if (!NodeFS.existsSync(NodePath.join(sdkHeaders, "functional"))) {
    throw new LauncherError(
      "clang++ cannot find the C++ standard headers. Reinstall the Command Line Tools with `xcode-select --install`.",
    );
  }
  log("Using the SDK's C++ headers; the Command Line Tools' own copy is incomplete.");
  const flag = `-isystem ${sdkHeaders}`;
  return {
    ...process.env,
    CXX: `clang++ ${flag}`,
    CXXFLAGS: [process.env.CXXFLAGS, flag].filter(Boolean).join(" "),
  };
}

function build(name: string) {
  const finalDir = NodePath.join(releaseDir, name);
  const partialDir = NodePath.join(releaseDir, `.${name}.partial`);
  NodeFS.rmSync(partialDir, { recursive: true, force: true });
  NodeFS.rmSync(finalDir, { recursive: true, force: true });
  log(`Building ${name}. This takes a few minutes.`);
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone local tooling has no Effect runtime.
  const arch = NodeOS.arch() === "arm64" ? "arm64" : "x64";
  const result = NodeChildProcess.spawnSync(
    process.execPath,
    [
      "scripts/build-desktop-artifact.ts",
      "--platform",
      "mac",
      "--target",
      "dir",
      "--arch",
      arch,
      "--output-dir",
      partialDir,
    ],
    { cwd: repoRoot, env: nativeBuildEnv(), stdio: "inherit" },
  );
  if (result.status !== 0) {
    NodeFS.rmSync(partialDir, { recursive: true, force: true });
    throw new LauncherError(`The build failed (exit ${result.status}). See the output above.`);
  }
  NodeFS.renameSync(partialDir, finalDir);
}

function builtApp(name: string) {
  const macDir = NodePath.join(releaseDir, name, "mac");
  const app = NodePath.join(macDir, `${APP_NAME}.app`);
  return NodeFS.existsSync(NodePath.join(app, "Contents", "Info.plist")) ? app : null;
}

function runningBundlePath() {
  const result = run("lsappinfo", ["info", "-only", "bundlepath", "-app", APP_ID]);
  return /="(.+)"$/.exec(result.stdout)?.[1] ?? null;
}

function isRunning() {
  return run("osascript", ["-e", `application id "${APP_ID}" is running`]).stdout === "true";
}

function quitRunningApp() {
  if (!isRunning()) return;
  log(`Asking the open ${APP_NAME} to quit.`);
  run("osascript", ["-e", `tell application id "${APP_ID}" to quit`]);
  const deadline = Date.now() + QUIT_TIMEOUT_MS;
  while (isRunning()) {
    if (Date.now() > deadline) {
      throw new LauncherError(
        `${APP_NAME} is still open, perhaps waiting on a question. Quit it yourself, then run this again.`,
      );
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
}

function withInstallLock<A>(task: () => A): A {
  NodeFS.mkdirSync(installDir, { recursive: true });
  for (;;) {
    try {
      NodeFS.mkdirSync(installLock);
      break;
    } catch {
      let owner = 0;
      try {
        owner = Number(NodeFS.readFileSync(NodePath.join(installLock, "pid"), "utf8"));
        // Signal 0 only asks whether the process exists.
        process.kill(owner, 0);
      } catch {
        owner = 0;
      }
      if (owner > 0) throw new LauncherError(`Another app:local run (pid ${owner}) is installing.`);
      NodeFS.rmSync(installLock, { recursive: true, force: true });
    }
  }
  NodeFS.writeFileSync(NodePath.join(installLock, "pid"), String(process.pid));
  try {
    return task();
  } finally {
    NodeFS.rmSync(installLock, { recursive: true, force: true });
  }
}

function install(source: string, name: string) {
  const incoming = NodePath.join(installDir, `.${APP_NAME}.app.incoming`);
  const outgoing = NodePath.join(installDir, `.${APP_NAME}.app.outgoing`);
  NodeFS.rmSync(incoming, { recursive: true, force: true });
  NodeFS.rmSync(outgoing, { recursive: true, force: true });
  // ditto keeps the framework symlinks and metadata that cp can flatten.
  if (!run("ditto", [source, incoming]).ok) {
    NodeFS.rmSync(incoming, { recursive: true, force: true });
    throw new LauncherError(`Could not copy ${source} into ${installDir}.`);
  }
  quitRunningApp();
  if (NodeFS.existsSync(installedApp)) NodeFS.renameSync(installedApp, outgoing);
  try {
    NodeFS.renameSync(incoming, installedApp);
  } catch (error) {
    if (NodeFS.existsSync(outgoing)) NodeFS.renameSync(outgoing, installedApp);
    throw error;
  }
  NodeFS.writeFileSync(installedMarker, `${name}\n`);
  NodeFS.rmSync(outgoing, { recursive: true, force: true });
  // Point Launch Services at the new copy rather than an older build folder.
  run(
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
    ["-f", installedApp],
  );
  log(`Installed ${name} at ${installedApp}.`);
}

function pruneOldBuilds(current: string) {
  const builds = NodeFS.readdirSync(releaseDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^local-[0-9a-f]+(-dirty)?$/.test(entry.name))
    .filter((entry) => entry.name !== current)
    .map((entry) => {
      const path = NodePath.join(releaseDir, entry.name);
      return { path, modified: NodeFS.statSync(path).mtimeMs };
    })
    .toSorted((a, b) => b.modified - a.modified);
  for (const old of builds.slice(KEPT_OLDER_BUILDS)) {
    NodeFS.rmSync(old.path, { recursive: true, force: true });
    log(`Removed old build ${NodePath.basename(old.path)}.`);
  }
}

function main() {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone local tooling has no Effect runtime.
  if (NodeOS.platform() !== "darwin") throw new LauncherError("app:local only supports macOS.");
  const rebuild = process.argv.includes("--rebuild");
  const { name, dirty } = buildName();
  if (dirty) log("Uncommitted changes are included in this build.");

  const installed = NodeFS.existsSync(installedMarker)
    ? NodeFS.readFileSync(installedMarker, "utf8").trim()
    : null;
  const upToDate = !rebuild && !dirty && installed === name && NodeFS.existsSync(installedApp);

  if (!upToDate) {
    if (rebuild || dirty || !builtApp(name)) build(name);
    const app = builtApp(name);
    if (!app) throw new LauncherError(`The build finished without ${APP_NAME}.app.`);
    withInstallLock(() => install(app, name));
    pruneOldBuilds(name);
  } else if (isRunning() && runningBundlePath() !== installedApp) {
    // An older build folder is open; replace it with the installed copy.
    quitRunningApp();
  } else {
    log(`${name} is already installed.`);
  }

  if (!run("open", [installedApp]).ok) throw new LauncherError(`Could not open ${installedApp}.`);
  log(`${APP_NAME} (${name}) is open.`);
}

try {
  main();
} catch (error) {
  console.error(`[app:local] ${error instanceof LauncherError ? error.message : String(error)}`);
  process.exitCode = 1;
}
