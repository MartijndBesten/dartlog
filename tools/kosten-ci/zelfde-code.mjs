#!/usr/bin/env node
// Bepaalt of de code op main al aantoonbaar is getest in de pull request die zojuist is samengevoegd.
//
// "Aantoonbaar dezelfde code" betekent hier: dezelfde git-tree. Een tree-hash dekt de volledige
// bestandsinhoud van de commit. Zijn de trees gelijk, dan is er letterlijk niets veranderd ten opzichte
// van wat de eindcontrole op de pull request heeft getest, en voegt opnieuw testen niets toe.
//
// Zet 'overslaan=true' in GITHUB_OUTPUT als de zware tests mogen worden overgeslagen.
// Faalt veilig: bij twijfel, geen PR gevonden, of een afwijkende tree -> overslaan=false.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const uit = (sleutel, waarde) => {
  const f = process.env.GITHUB_OUTPUT;
  if (f) appendFileSync(f, `${sleutel}=${waarde}\n`);
  console.log(`${sleutel}=${waarde}`);
};

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();

function melden(reden, overslaan) {
  console.log(reden);
  uit('overslaan', overslaan ? 'true' : 'false');
  process.exit(0);
}

const sha = process.env.GITHUB_SHA;
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
if (!sha || !repo || !token) melden('Geen GITHUB_SHA, _REPOSITORY of _TOKEN: volledige tests draaien.', false);

let prs;
try {
  const r = await fetch(`https://api.github.com/repos/${repo}/commits/${sha}/pulls`, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}` },
  });
  if (!r.ok) melden(`GitHub API gaf ${r.status}: volledige tests draaien.`, false);
  prs = await r.json();
} catch (e) {
  melden(`API niet bereikbaar (${e.message}): volledige tests draaien.`, false);
}

const pr = (prs || []).find((p) => p.merged_at);
if (!pr) melden('Geen samengevoegde pull request bij deze commit: volledige tests draaien.', false);

let treeMain;
let treeKop;
try {
  treeMain = git('rev-parse', `${sha}^{tree}`);
  git('fetch', '--no-tags', '--depth=1', 'origin', pr.head.sha);
  treeKop = git('rev-parse', `${pr.head.sha}^{tree}`);
} catch (e) {
  melden(`Kon de trees niet vergelijken (${e.message}): volledige tests draaien.`, false);
}

if (treeMain === treeKop) {
  melden(`Tree van main is gelijk aan de geteste kop van PR #${pr.number} (${treeMain.slice(0, 12)}): zware tests overslaan.`, true);
}
melden(`Tree van main (${treeMain.slice(0, 12)}) wijkt af van PR #${pr.number} (${treeKop.slice(0, 12)}): volledige tests draaien.`, false);
