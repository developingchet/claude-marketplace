import test from "node:test";
import assert from "node:assert/strict";
import {
  GitHubError,
  GitHubRedirectError,
  getPluginManifest,
  getRepo,
  githubRequest,
  listPublicRepos,
} from "../scripts/lib/github.mjs";

function response(body, status = 200, headers = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

test("githubRequest returns a 404 result without treating it as a crash", async () => {
  const result = await githubRequest("/missing", {
    fetchImpl: async () => response({ message: "Not Found" }, 404),
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 404);
  assert.equal(result.data, null);
});

test("githubRequest refuses redirects", async () => {
  await assert.rejects(
    () =>
      githubRequest("/moved", {
        fetchImpl: async () =>
          new Response(null, {
            status: 301,
            headers: { location: "https://github.com/other/repo" },
          }),
      }),
    (error) => error instanceof GitHubRedirectError && /refusing to follow/.test(error.message),
  );
});

test("githubRequest retries a server error", async () => {
  let calls = 0;
  const result = await githubRequest("/retry", {
    maxAttempts: 2,
    sleep: async () => {},
    fetchImpl: async () => {
      calls += 1;
      return calls === 1 ? response({ message: "boom" }, 500) : response({ ok: true });
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(result.data, { ok: true });
});

test("githubRequest gives up on a rate limit", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      githubRequest("/rate", {
        maxAttempts: 2,
        sleep: async () => {},
        fetchImpl: async () => {
          calls += 1;
          return response({ message: "rate limited" }, 403, {
            "x-ratelimit-remaining": "0",
          });
        },
      }),
    (error) => error instanceof GitHubError && error.status === 403,
  );
  assert.equal(calls, 2);
});

test("githubRequest honors Retry-After in seconds", async () => {
  let calls = 0;
  const delays = [];
  const result = await githubRequest("/wait", {
    maxAttempts: 2,
    sleep: async (milliseconds) => {
      delays.push(milliseconds);
    },
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? response({ message: "slow down" }, 429, { "retry-after": "2" })
        : response({ ok: true });
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(delays, [2000]);
  assert.deepEqual(result.data, { ok: true });
});

test("githubRequest retries a secondary rate limit", async () => {
  let calls = 0;
  const result = await githubRequest("/secondary", {
    maxAttempts: 2,
    sleep: async () => {},
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? response(
            { message: "You have exceeded a secondary rate limit" },
            403,
            { "retry-after": "1" },
          )
        : response({ ok: true });
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(result.data, { ok: true });
});

test("listPublicRepos filters private, fork, archived, and disabled repositories", async () => {
  const repos = [
    { name: "valid", private: false, fork: false, archived: false, owner: { login: "developingchet" } },
    { name: "private", private: true, fork: false, archived: false, owner: { login: "developingchet" } },
    { name: "fork", private: false, fork: true, archived: false, owner: { login: "developingchet" } },
    { name: "archived", private: false, fork: false, archived: true, owner: { login: "developingchet" } },
    { name: "disabled", private: false, fork: false, archived: false, disabled: true, owner: { login: "developingchet" } },
  ];
  const result = await listPublicRepos("developingchet", {
    token: "test",
    fetchImpl: async () => response(repos),
  });
  assert.deepEqual(result.map((repo) => repo.name), ["valid"]);
});

test("listPublicRepos follows pagination until a short page", async () => {
  const firstPage = Array.from({ length: 100 }, (_, index) => ({
    name: `r${String(index).padStart(3, "0")}`,
    private: false,
    fork: false,
    archived: false,
    owner: { login: "developingchet" },
  }));
  const pages = [firstPage, [
    { name: "last", private: false, fork: false, archived: false, owner: { login: "developingchet" } },
  ]];
  const result = await listPublicRepos("developingchet", {
    token: "test",
    fetchImpl: async (url) => {
      const page = new URL(url).searchParams.get("page");
      return response(pages[Number(page) - 1]);
    },
  });
  assert.equal(result.length, 101);
  assert.equal(result[0].name, "last");
});

test("getRepo rejects a repository that resolves to another owner", async () => {
  await assert.rejects(
    () =>
      getRepo("developingchet", "repo", {
        token: "test",
        fetchImpl: async () =>
          response({ full_name: "other/repo", owner: { login: "other" } }),
      }),
    /refusing to use it/,
  );
});

test("getRepo returns null for a missing repository", async () => {
  const result = await getRepo("developingchet", "missing", {
    token: "test",
    fetchImpl: async () => response({ message: "Not Found" }, 404),
  });
  assert.equal(result, null);
});

test("getPluginManifest reports a missing manifest", async () => {
  const result = await getPluginManifest("developingchet", "repo", {
    token: "test",
    fetchImpl: async () => response({ message: "Not Found" }, 404),
  });
  assert.deepEqual(result, { found: false });
});

test("getPluginManifest reports invalid JSON", async () => {
  const result = await getPluginManifest("developingchet", "repo", {
    token: "test",
    fetchImpl: async () =>
      response({
        type: "file",
        encoding: "base64",
        size: 8,
        content: Buffer.from("not json").toString("base64"),
      }),
  });
  assert.equal(result.found, true);
  assert.match(result.error, /invalid JSON/);
});

test("getPluginManifest accepts base64 with line breaks", async () => {
  const manifest = { name: "ok", description: "d", license: "MIT" };
  const content = Buffer.from(JSON.stringify(manifest))
    .toString("base64")
    .replace(/(.{4})/g, "$1\n");
  const result = await getPluginManifest("developingchet", "repo", {
    token: "test",
    fetchImpl: async () =>
      response({ type: "file", encoding: "base64", size: 10, content }),
  });
  assert.equal(result.found, true);
  assert.deepEqual(result.manifest, manifest);
});

test("getPluginManifest refuses a symlink", async () => {
  const result = await getPluginManifest("developingchet", "repo", {
    token: "test",
    fetchImpl: async () =>
      response({ type: "symlink", encoding: "none", size: 10, content: "" }),
  });
  assert.equal(result.found, true);
  assert.match(result.error, /not a readable file/);
});
