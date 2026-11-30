const USER = "ahmwtcan";
const TOKEN = process.env.METRICS_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
const OUT_DIR = new URL("..", import.meta.url);

const HIDDEN_LANGS = new Set([
  "HTML",
  "CSS",
  "SCSS",
  "Less",
  "Dockerfile",
  "Makefile",
  "CMake",
  "Shell",
  "PowerShell",
  "Batchfile",
  "VBScript",
  "Ruby",
  "Objective-C",
  "Kotlin",
  "Swift",
  "C",
  "C++",
  "Markdown",
  "JSON",
  "YAML",
  "TOML",
  "XML",
  "SVG",
  "Jupyter Notebook",
  "Handlebars",
  "Mustache",
]);

const EXCLUDED_REPOS = new Set(
  (process.env.EXCLUDED_REPOS || "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean),
);

const THEMES = {
  dark: {
    bg: "#141414",
    number: "#EDE8DF",
    label: "#8B8B8B",
    accent: "#2EC8D8",
    title: "#EDE8DF",
    name: "#C8C8C8",
    percent: "#C8C8C8",
    track: "#3D3D3D",
  },
  light: {
    bg: "#F3EEE6",
    number: "#1C1917",
    label: "#8A8580",
    accent: "#1B8A96",
    title: "#1C1917",
    name: "#5C574F",
    percent: "#5C574F",
    track: "#E6DFD4",
  },
};

if (!TOKEN) {
  throw new Error("Set METRICS_TOKEN, GITHUB_TOKEN, or GH_TOKEN");
}

async function graphql(query, variables = {}) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "ahmwtcan-metrics",
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) {
    throw new Error(`GraphQL failed: ${JSON.stringify(body.errors || body)}`);
  }
  return body.data;
}

function formatCount(n) {
  return new Intl.NumberFormat("en-US").format(n);
}

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function metricsSvg(theme, stats) {
  const t = THEMES[theme];
  const items = [
    { value: stats.contributions, label: "contributions" },
    { value: stats.pullRequests, label: "pull requests" },
    { value: stats.repositories, label: "repositories" },
    { value: stats.contributedTo, label: "contributed to" },
  ];
  const cols = items
    .map((item, i) => {
      const x = 48 + i * 208;
      return `
      <text x="${x}" y="64" fill="${t.number}" font-size="32" font-weight="700">${formatCount(item.value)}</text>
      <text x="${x}" y="92" fill="${t.label}" font-size="14">${esc(item.label)}</text>
      <rect x="${x}" y="108" width="36" height="3" rx="1.5" fill="${t.accent}"/>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="880" height="148" viewBox="0 0 880 148" role="img" aria-label="GitHub metrics">
  <rect width="880" height="148" rx="24" fill="${t.bg}"/>
  <g font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
    ${cols}
  </g>
</svg>
`;
}

function langsSvg(theme, langs) {
  const t = THEMES[theme];
  const rows = langs
    .map((lang, i) => {
      const y = 62 + i * 32;
      const barWidth = Math.max(8, Math.round((lang.percent / 100) * 520));
      return `
      <text x="36" y="${y + 4}" fill="${t.name}" font-size="14">${esc(lang.name)}</text>
      <rect x="168" y="${y - 8}" width="520" height="12" rx="6" fill="${t.track}"/>
      <rect x="168" y="${y - 8}" width="${barWidth}" height="12" rx="6" fill="${t.accent}"/>
      <text x="844" y="${y + 4}" fill="${t.percent}" font-size="14" text-anchor="end">${lang.percent}%</text>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="880" height="196" viewBox="0 0 880 196" role="img" aria-label="Top languages">
  <rect width="880" height="196" rx="24" fill="${t.bg}"/>
  <g font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
    <text x="36" y="36" fill="${t.title}" font-size="16" font-weight="700">languages</text>
    ${rows}
  </g>
</svg>
`;
}

function topLanguages(repos) {
  const bytes = new Map();
  for (const repo of repos) {
    if (EXCLUDED_REPOS.has(repo.name)) continue;
    for (const edge of repo.languages.edges) {
      if (HIDDEN_LANGS.has(edge.node.name)) continue;
      bytes.set(edge.node.name, (bytes.get(edge.node.name) || 0) + edge.size);
    }
  }
  const ranked = [...bytes.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked.slice(0, 4);
  const total = top.reduce((sum, [, size]) => sum + size, 0) || 1;
  let percents = top.map(([name, size]) => ({
    name,
    percent: Math.round((size / total) * 100),
  }));
  const drift = percents.reduce((sum, lang) => sum + lang.percent, 0) - 100;
  if (percents.length && drift !== 0) percents[0].percent -= drift;
  return percents;
}

const data = await graphql(`
  query ($login: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar { totalContributions }
      }
      pullRequests { totalCount }
      repositories(ownerAffiliations: OWNER) { totalCount }
      repositoriesContributedTo(
        contributionTypes: [COMMIT, PULL_REQUEST, ISSUE, REPOSITORY]
        includeUserRepositories: false
      ) { totalCount }
      owned: repositories(first: 100, ownerAffiliations: OWNER, isFork: false) {
        nodes {
          name
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges { size node { name } }
          }
        }
      }
    }
  }
`, { login: USER });

const user = data.user;
const stats = {
  contributions: user.contributionsCollection.contributionCalendar.totalContributions,
  pullRequests: user.pullRequests.totalCount,
  repositories: user.repositories.totalCount,
  contributedTo: user.repositoriesContributedTo.totalCount,
};
const langs = topLanguages(user.owned.nodes);

const files = {
  "metrics-dark.svg": metricsSvg("dark", stats),
  "metrics-light.svg": metricsSvg("light", stats),
  "langs-dark.svg": langsSvg("dark", langs),
  "langs-light.svg": langsSvg("light", langs),
};

const { writeFile } = await import("node:fs/promises");
for (const [name, contents] of Object.entries(files)) {
  await writeFile(new URL(name, OUT_DIR), contents);
}

console.log(JSON.stringify({ stats, langs }, null, 2));
