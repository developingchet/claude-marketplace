const DEFAULT_API_BASE = "https://api.github.com";
const USER_AGENT = "chet-plugins-catalog";
const MAX_PAGES = 100;
const MAX_MANIFEST_BYTES = 256 * 1024;

export class GitHubError extends Error {
  constructor(message, { status, url, retryable = false } = {}) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
    this.url = url;
    this.retryable = retryable;
  }
}

export class GitHubRedirectError extends GitHubError {
  constructor(message, { status, url } = {}) {
    super(message, { status, url });
    this.name = "GitHubRedirectError";
  }
}

function defaultSleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function githubRequest(
  path,
  {
    token,
    apiBase = DEFAULT_API_BASE,
    fetchImpl = fetch,
    sleep = defaultSleep,
    maxAttempts = 4,
  } = {},
) {
  const url = `${apiBase.replace(/\/+$/, "")}${path}`;
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": USER_AGENT,
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(url, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      lastError = new GitHubError(`Request failed for ${url}: ${error.message}`, { url });
      if (attempt < maxAttempts) {
        await sleep(2 ** (attempt - 1) * 500);
        continue;
      }
      throw lastError;
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      throw new GitHubRedirectError(
        `GitHub redirected ${url} to ${location ?? "an unknown location"}; refusing to follow`,
        { status: response.status, url },
      );
    }
    if (response.status === 404) {
      return { ok: false, status: 404, data: null, headers: response.headers };
    }
    if (response.ok) {
      if (response.status === 204) {
        return { ok: true, status: 204, data: null, headers: response.headers };
      }
      let data;
      try {
        data = await response.json();
      } catch (error) {
        throw new GitHubError(`Invalid JSON from ${url}: ${error.message}`, {
          status: response.status,
          url,
        });
      }
      return { ok: true, status: response.status, data, headers: response.headers };
    }

    const retryAfter = response.headers.get("retry-after");
    const rateLimited =
      response.status === 429 ||
      (response.status === 403 &&
        (response.headers.get("x-ratelimit-remaining") === "0" || retryAfter !== null));
    const retryable = rateLimited || response.status >= 500;
    let bodyText = "";
    try {
      const text = await response.text();
      if (text) bodyText = `: ${text.slice(0, 1000)}`;
    } catch {
      // The status and URL still identify the failure.
    }
    lastError = new GitHubError(`GitHub API ${response.status} for ${url}${bodyText}`, {
      status: response.status,
      url,
      retryable,
    });
    if (!retryable || attempt === maxAttempts) throw lastError;
    const retryAfterSeconds = retryAfter === null ? Number.NaN : Number(retryAfter);
    const retryAfterTime = retryAfter === null ? Number.NaN : Date.parse(retryAfter);
    let delay = 2 ** (attempt - 1) * 500;
    if (Number.isFinite(retryAfterSeconds)) delay = retryAfterSeconds * 1000;
    else if (Number.isFinite(retryAfterTime)) delay = Math.max(0, retryAfterTime - Date.now());
    await sleep(Number.isFinite(delay) && delay > 0 ? Math.min(Math.max(delay, 500), 10_000) : 500);
  }
  throw lastError;
}

export async function listPublicRepos(owner, options = {}) {
  const repos = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await githubRequest(
      `/users/${encodeURIComponent(owner)}/repos?type=owner&per_page=100&page=${page}`,
      options,
    );
    if (!response.ok) {
      throw new GitHubError(`Could not list repositories for ${owner}`, {
        status: response.status,
      });
    }
    if (!Array.isArray(response.data)) {
      throw new GitHubError(`Repository listing for ${owner} was not an array`);
    }
    repos.push(...response.data);
    if (response.data.length < 100) break;
    if (page === MAX_PAGES) {
      throw new GitHubError(`Repository listing for ${owner} exceeded ${MAX_PAGES} pages`);
    }
  }

  return repos
    .filter(
      (repo) =>
        repo &&
        typeof repo.name === "string" &&
        repo.private === false &&
        repo.fork === false &&
        repo.archived === false &&
        repo.disabled !== true,
    )
    .filter(
      (repo) =>
        repo.owner &&
        typeof repo.owner.login === "string" &&
        repo.owner.login.toLowerCase() === owner.toLowerCase(),
    )
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export async function getRepo(owner, repo, options = {}) {
  const expected = `${owner}/${repo}`.toLowerCase();
  const response = await githubRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    options,
  );
  if (!response.ok) {
    if (response.status === 404) return null;
    throw new GitHubError(`Could not read repository ${owner}/${repo}`, {
      status: response.status,
    });
  }
  const data = response.data;
  if (
    !data ||
    typeof data.full_name !== "string" ||
    data.full_name.toLowerCase() !== expected ||
    !data.owner ||
    typeof data.owner.login !== "string" ||
    data.owner.login.toLowerCase() !== owner.toLowerCase()
  ) {
    throw new GitHubError(
      `Repository ${owner}/${repo} resolved to ${data?.full_name ?? "an unknown repository"}; refusing to use it`,
    );
  }
  return data;
}

export async function getPluginManifest(owner, repo, options = {}) {
  let response;
  try {
    response = await githubRequest(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/.claude-plugin/plugin.json`,
      options,
    );
  } catch (error) {
    if (
      error instanceof GitHubError &&
      error.status === 403 &&
      /too large|larger than 1 MB|1 MB/i.test(error.message)
    ) {
      return { found: true, error: "the plugin manifest exceeds the Contents API size limit" };
    }
    throw error;
  }
  if (!response.ok) {
    if (response.status === 404) return { found: false };
    throw new GitHubError(`Could not read the plugin manifest for ${owner}/${repo}`, {
      status: response.status,
    });
  }

  const data = response.data;
  if (!data || data.type !== "file" || data.encoding !== "base64" || typeof data.content !== "string") {
    return { found: true, error: "the plugin manifest is not a readable file" };
  }
  if (typeof data.size === "number" && data.size > MAX_MANIFEST_BYTES) {
    return { found: true, error: `the plugin manifest exceeds ${MAX_MANIFEST_BYTES} bytes` };
  }

  const text = Buffer.from(data.content, "base64").toString("utf8");
  if (Buffer.byteLength(text, "utf8") > MAX_MANIFEST_BYTES) {
    return { found: true, error: `the plugin manifest exceeds ${MAX_MANIFEST_BYTES} bytes` };
  }
  try {
    return { found: true, manifest: JSON.parse(text) };
  } catch (error) {
    return { found: true, error: `invalid JSON: ${error.message}` };
  }
}
