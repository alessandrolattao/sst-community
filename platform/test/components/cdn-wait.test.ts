import { describe, beforeAll, it, expect, vi } from "vitest";
import * as pulumi from "@pulumi/pulumi";

// Suppress Pulumi "Trace events are unavailable" errors in test environment
process.on("unhandledRejection", (err: any) => {
  if (err?.code === "ERR_TRACE_EVENTS_UNAVAILABLE") return;
  throw err;
});

// @ts-ignore
global.$app = { name: "app", stage: "test" };
global.$util = pulumi;

const WAITER = ".sst.aws.DistributionDeploymentWaiter";

class Resource extends pulumi.CustomResource {
  constructor(
    name: string,
    props: pulumi.Inputs,
    opts?: pulumi.CustomResourceOptions,
  ) {
    super("test:index:Resource", name, props, opts);
  }
}

// The resources Pulumi was asked to create, and those it has created. The
// waiter is created only once the test lets it, as the distribution's
// deployment ends only minutes after the distribution is created.
const asked: string[] = [];
const created: string[] = [];
let deployed: () => void;
const deployment = new Promise<void>((resolve) => (deployed = resolve));

pulumi.runtime.setMocks(
  {
    newResource: async function (args: pulumi.runtime.MockResourceArgs) {
      asked.push(args.name);
      if (args.name.endsWith(WAITER)) await deployment;
      created.push(args.name);
      return {
        id: args.name + "_id",
        state: {
          ...args.inputs,
          arn: `arn:aws:mock:us-east-1:123456789012:${args.name}`,
          etag: "etag",
          domainName: "d111111abcdef8.cloudfront.net",
          ...(args.name.endsWith(WAITER) ? { isDone: true } : {}),
        },
      };
    },
    call: function (args: pulumi.runtime.MockCallArgs) {
      return args.inputs;
    },
  },
  "project",
  "stack",
  false,
);

const args = {
  origins: [
    {
      originId: "default",
      domainName: "example.com",
      customOriginConfig: {
        httpPort: 80,
        httpsPort: 443,
        originProtocolPolicy: "https-only",
        originSslProtocols: ["TLSv1.2"],
      },
    },
  ],
  defaultCacheBehavior: {
    targetOriginId: "default",
    viewerProtocolPolicy: "redirect-to-https",
    allowedMethods: ["GET", "HEAD"],
    cachedMethods: ["GET", "HEAD"],
    cachePolicyId: "658327ea-f89d-4fab-a63d-7e88639e58f6",
  },
};

describe("Cdn with wait", function () {
  it("gives its distribution once the distribution is deployed", async () => {
    const { Cdn } = await import("../../src/components/aws/cdn");
    const cdn = new Cdn("Site", args);
    // as a resource that must reach the deployed distribution
    new Resource("DependsOn", {}, { dependsOn: [cdn.nodes.distribution] });
    // as an invalidation of the distribution
    new Resource("Input", { distributionId: cdn.nodes.distribution.id });

    await vi.waitFor(() => expect(asked).toContain("SiteWaiter" + WAITER), {
      timeout: 20000,
    });
    // let anything that isn't waiting for the waiter be asked for
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(created).toContain("SiteDistribution");
    expect(asked).not.toContain("DependsOn");
    expect(asked).not.toContain("Input");

    deployed();
    await vi.waitFor(
      () =>
        expect(created).toEqual(expect.arrayContaining(["DependsOn", "Input"])),
      { timeout: 20000 },
    );
    expect(created.indexOf("DependsOn")).toBeGreaterThan(
      created.indexOf("SiteWaiter" + WAITER),
    );
  }, 60000);
});

// Pulumi updates the waiter, and so waits for the deployment, only for a change
// the waiter doesn't ignore.
describe("Cdn's waiter", function () {
  const options = new Map<string, pulumi.CustomResourceOptions>();
  let Cdn: typeof import("../../src/components/aws/cdn").Cdn;

  beforeAll(async () => {
    await pulumi.runtime.runInPulumiStack(async () => {
      pulumi.runtime.registerStackTransformation((resource) => {
        options.set(resource.name, resource.opts);
        return undefined;
      });
      Cdn = (await import("../../src/components/aws/cdn")).Cdn;
      return {};
    });
  }, 60000);

  // the changes the waiter of a Cdn ignores
  const ignored = async (name: string) => {
    const waiter = `${name}Waiter${WAITER}`;
    await vi.waitFor(() => expect([...options.keys()]).toContain(waiter), {
      timeout: 20000,
    });
    return options.get(waiter)!.ignoreChanges;
  };

  it("follows the distribution's changes with wait unset", async () => {
    new Cdn("Unset", args);
    expect(await ignored("Unset")).toBeUndefined();
  }, 60000);

  it("follows the distribution's changes with wait: true", async () => {
    new Cdn("Waits", { ...args, wait: true });
    expect(await ignored("Waits")).toBeUndefined();
  }, 60000);

  it("ignores the distribution's changes with wait: false", async () => {
    new Cdn("DoesNotWait", { ...args, wait: false });
    expect(await ignored("DoesNotWait")).toEqual(["*"]);
  }, 60000);
});
