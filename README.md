<div align="center">
<pre>
  ░██████     ░██████   ░██████████
 ░██   ░██   ░██   ░██      ░██    
░██         ░██             ░██    
 ░████████   ░████████      ░██    
        ░██         ░██     ░██    
 ░██   ░██   ░██   ░██      ░██    
  ░██████     ░██████       ░██    
</pre>
</div>

<p align="center">
  <b>Alessandro Lattao version</b><br />
  <sub>Unofficial fork of <a href="https://github.com/sst-community/sst">SST</a>, on the community-maintained line &middot; deploys that skip what did not change</sub>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@alessandrolattao/sst"><img alt="npm" src="https://img.shields.io/npm/v/@alessandrolattao/sst.svg?style=flat-square" /></a>
  <a href="https://github.com/alessandrolattao/sst-community"><img alt="fork of sst-community/sst" src="https://img.shields.io/badge/fork%20of-sst--community%2Fsst-blue?style=flat-square" /></a>
  <a href="./LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-green?style=flat-square" /></a>
</p>

---

A personal fork of [SST](https://github.com/sst-community/sst) that makes deploys of large Go projects faster. It is built on [sst-community/sst](https://github.com/sst-community/sst), the community-maintained continuation of SST, since [anomalyco/sst](https://github.com/anomalyco/sst) stopped merging changes in October 2026.

Everything SST does, it still does. The changes matter most on a monorepo with many handlers: this fork was built against one with **438 Go Lambda functions**.

## What is different

- **A deploy builds only the Go handlers that changed.** SST builds and zips every function on every deploy, and only then lets Pulumi find out that most of the zips are the ones already uploaded: with a thousand handlers that is ten minutes of linking before the first resource moves. Each handler is now signed before it is built. One `go list -deps -export` over the module, about two seconds for 1,300 handlers with a warm build cache, gives the build ID Go itself assigns to every package; a handler's signature is the build IDs of its own package and of everything it imports, with the toolchain, the target, the flags, the module files and the resources linked to the function. The signature is recorded in the state, as an output of the function, once the function runs the zip of that build. On the next deploy a handler that signs the same is not built and not zipped, and its code object keeps the zip it has; one that signs differently is built as before. A change to a shared package rebuilds the handlers that import it, directly or through other packages, and no others. Whatever the signature cannot vouch for is built: a `postbuild` hook, `copyFiles`, a package that does not compile, a state whose code object is not the one the signature was recorded with (a deploy that failed half way). The first deploy after the upgrade builds everything and records the signatures. Every deploy signs the sources as they are when it starts, so a process that deploys more than once, as `sst dev` does for a function with `dev: false`, never signs a deploy with what an earlier one read.

  The deploy says what the signatures decided. A function that was built shows the signature it replaces and its own, or why the deployed zip could not be kept; the ones that were kept are counted in one line when the deploy ends:

  ```
  |  Build       services/orders/post (3.2s) signature 9f41c0aa → 02d3ad85
  |  Build       services/orders/get (2.9s) signature 68baefef, nothing deployed with a signature yet
  |  Unchanged   1297 functions, signatures match the deployed ones
  ```

  The log has one line per function, with the whole signatures and the reason a build was not signed. `SST_PRINT_LOGS=1` prints the log in the deploy output, which is what to turn on in CI to see why a function was or was not built.

- **The journaling backend says what it does.** Pulumi's steps can be journaled instead of rewriting the whole state file after each one: that is SST community's own since 4.29.0, with `SST_PULUMI_JOURNALING=true`, and so is skipping the saves of steps that change nothing. On top of it the fork keeps what SST community does not have. With `SST_PULUMI_JOURNALING_LOGS=true` as well, the deploy output says what the backend does and how long each part took, and `sst dev` gives it a tab of its own, Pulumi Backend, under SST. Without it, those lines go to `.sst/log/sst.log` only:

  ```
  |  Journal     saved 11003 resources, 54,477 KB, after 22008 entries, 22008 new (build 0.05s, encode 0.62s, write 0.03s)
  |  Journal     update succeeded: 22008 entries in 506 batches, applied in 1.15s, 0 left the state as it was; 1 save in 0.70s, slowest 0.70s
  ```

- **Resources show as done when they are.** Every resource that finishes asks for a push of the partial state, and SST queued those requests in a 1000-slot channel before handing the event to the UI, waiting whenever it was full. Pulumi reports every step, unchanged ones included, so on a large stack the UI fell behind Pulumi by as much as the pushes took, and the deploy went on after Pulumi had exited. One pending push request covers all those made meanwhile, since a push reads the state as it is when it runs, so the events now reach the UI as Pulumi writes them.

- **`sst dev` deploys once for many changes.** SST deploys once for every change to a file `sst.config.ts` reads, one after the other: a checkout or a pull that changes 80 of those files, or an agent that edits many at once, gives 80 deploys of the same thing, for hours on a large app. A deploy reads the files as they are when it starts, so one pending request covers every change made meanwhile. A checkout gives one deploy, and the changes made while a deploy runs give one more.

- **`sst dev` builds and deploys once the project has stopped changing.** SST's watcher reports every write as it comes, so a save that truncates a file and then writes it, a formatter right after a save, or an agent that edits many files gives a build or a deploy for each write, some of them from a file half written. The watcher now waits until nothing in the project has changed for a second, and reports every file that changed at once: one build and one deploy, from the files as they ended up. `SST_WATCHER_DEBOUNCE` sets the wait in milliseconds, in the shell or in `.env`, 1000 when unset. Files that never stop changing, such as a log, a local database or a bundler's output inside the watched paths, would hold the builds back: after ten seconds of changes `sst dev` builds and deploys what changed anyway, and again every ten seconds while they go on, and warns, with the files that changed most in `.sst/log/sst.log`.

- **A resource that depends on a CloudFront distribution waits for it to be deployed.** A `Cdn` with `wait`, as the one a `Router` creates, waits for CloudFront to deploy its distribution, but it handed the distribution out as soon as it was created, minutes earlier: a resource that depends on a Router's distribution, such as an API Gateway authorizer whose issuer is served through it, was created before the distribution answered. The distribution, its URL, ID and ARN now come once the deployment the `Cdn` waits for has finished.

- **A deploy that changes a CloudFront distribution waits for it to be deployed.** `wait` of a `Cdn` is `true` unless it is set, but left unset it made only the first deploy wait: a later one that changed the distribution ended while CloudFront was still deploying the change. `StaticSite`, the SSR sites, `WebFunction` and a `Router` without inline `routes` leave it unset. Such a deploy now ends once CloudFront has deployed the change, which took 47 seconds in a test, and one that doesn't change the distribution takes as long as before. `wait: false` in `transform.cdn` still turns the wait off.

- **A tab of `sst dev` started again logs to its own file.** The tabs share the environment `sst dev` starts them with, and each adds the path of its own log to it. A tab started again could read back the path another tab added, and wrote its log into that tab's file. Each tab now starts from a copy of its own.

## Installation

```bash
npm install @alessandrolattao/sst
# bun add @alessandrolattao/sst
```

Built for Linux (x64 and arm64) and macOS (Apple silicon and Intel). The binary is still called `sst`, so `bunx sst`, `npx sst` and every existing script keep working unchanged.

Versions are published as pre-releases (`4.25.0-alessandrolattao.16`), named after the upstream release they are built on, which means they must be pinned explicitly and will never be picked up by a `^4` range by accident. If your `sst.config.ts` declares a `version` constraint, it needs a pre-release floor to accept one, since SST checks it with Masterminds/semver where a plain `>=` never matches a pre-release:

```ts
version: ">= 4.13.1-0",
```

## Starting a new project

`sst init` writes an `sst.config.ts` for whatever it finds in the current
directory, so install the CLI first and let it generate the config:

```bash
mkdir my-app && cd my-app
npm init -y
npm install @alessandrolattao/sst@4.25.0-alessandrolattao.16
npx sst init
```

Then open the generated `sst.config.ts` and add the pre-release floor to its
`app()` return, otherwise the CLI refuses to run against its own config:

```ts
export default $config({
  app(input) {
    return {
      name: "my-app",
      version: ">= 4.13.1-0",
      home: "aws",
    };
  },
  async run() {},
});
```

From here everything is upstream SST: `npx sst deploy --stage dev`,
`npx sst dev`, and the [getting started guides](https://sst.dev/docs/start/aws/api)
apply unchanged.

## Relationship with upstream

This fork tracks the stable 4.x releases of [`sst-community/sst`](https://github.com/sst-community/sst) and is kept in sync with them automatically: a daily job rebases the patches onto each new release tag, verifies the result builds and passes, and publishes a matching build. When a rebase conflicts it stops and opens an issue instead of publishing something nobody read. Its main branch, its pre-releases and a new major line are never followed automatically. Branches:

- `dev`: upstream's latest stable release, never committed to directly
- `feat/…`: one branch per change, rebased on `dev`, each self-contained enough to be sent upstream
- `alessandrolattao`: what actually gets built and published, upstream plus the patches plus the fork's own naming

The published package is renamed so it can sit next to the real one without claiming its name. Everything else, including the `SST_BIN_PATH` escape hatch, behaves exactly as upstream.

## Upstream documentation

The fork changes no behaviour you interact with, so upstream's docs apply as they are:

- [Docs](https://sst.dev/docs/)
- [CLI reference](https://sst.dev/docs/reference/cli/)
- [Components](https://sst.dev/docs/components/)

## Running locally

Run `bun run setup`. You need [Go](https://go.dev/) and [Bun](https://bun.sh/) installed.

```bash
cd examples/aws-api
go run ../../cmd/sst <command>
```

To try a build of this fork against a real project without publishing anything, point `SST_BIN_PATH` at it:

```bash
go build -o /tmp/sst ./cmd/sst
SST_BIN_PATH=/tmp/sst bunx sst deploy --stage dev
```

## License

MIT, same as upstream. See [LICENSE](./LICENSE), which keeps the original SST copyright.
