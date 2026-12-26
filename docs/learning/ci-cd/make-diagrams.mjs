// Guide 2 (CI/CD and the release train). Renders portrait dark diagrams (900px wide) to PNG. Usage: node make.mjs <outdir>
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { mkdirSync } from 'node:fs';
const out = process.argv[2]; mkdirSync(out, { recursive: true });
const BG='#121212', LINE='#9A9A9A', TXT='#E6E6E6', HEAD='#FFFFFF', MUTED='#B0B0B0', BOX='#1E1E1E';
// box(x,y,w,h,title,sub)
const box=(x,y,w,h,t,s='',dash=false,fs=34)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${BOX}" stroke="${LINE}" stroke-width="3" ${dash?'stroke-dasharray="12 8"':''}/>
<text x="${x+w/2}" y="${y+(s?h/2-6:h/2+12)}" fill="${HEAD}" font-size="${fs}" font-weight="700" text-anchor="middle">${t}</text>
${s?s.split('|').map((l,i)=>`<text x="${x+w/2}" y="${y+h/2+34+i*34}" fill="${MUTED}" font-size="27" text-anchor="middle">${l}</text>`).join(''):''}`;
const arrow=(x1,y1,x2,y2,label='')=>`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${LINE}" stroke-width="4" marker-end="url(#a)"/>${label?`<text x="${(x1+x2)/2+16}" y="${(y1+y2)/2+10}" fill="${MUTED}" font-size="26">${label}</text>`:''}`;
const num=(x,y,n)=>`<circle cx="${x}" cy="${y}" r="22" fill="${BG}" stroke="${TXT}" stroke-width="3"/><text x="${x}" y="${y+10}" fill="${TXT}" font-size="28" font-weight="700" text-anchor="middle">${n}</text>`;
const title=(t)=>`<text x="450" y="64" fill="${HEAD}" font-size="40" font-weight="700" text-anchor="middle">${t}</text>`;
const D = {
'01-change-to-live': [1500, title('From a change to live')+
 box(200,110,500,120,'Branch','F-label, one feature')+num(160,170,1)+arrow(450,230,450,290,'pull request')+
 box(200,290,500,120,'CI checks','must be green')+num(160,350,2)+arrow(450,410,450,470,'merge')+
 box(200,470,500,120,'develop','3.2.0-dev')+num(160,530,3)+arrow(450,590,450,650,'owner, laptop')+
 box(200,650,500,120,'Dev stack','plan, apply, verify')+num(160,710,4)+arrow(450,770,450,830,'Sunday')+
 box(200,830,500,120,'Release PR','develop into main')+num(160,890,5)+arrow(450,950,450,1010,'tag vX.Y.Z')+
 box(200,1010,500,120,'main','the released code')+num(160,1070,6)+arrow(450,1130,450,1190,'owner, laptop')+
 box(200,1190,500,120,'Prod stack','plan, apply, verify')+num(160,1250,7)+
 `<text x="450" y="1400" fill="${MUTED}" font-size="27" text-anchor="middle">Nothing reaches prod without passing dev.</text>`],
'02-what-ci-checks': [1220, title('What CI checks on every PR')+
 box(250,110,400,120,'Pull request','or a push')+num(210,170,1)+
 arrow(330,230,150,330)+arrow(450,230,450,330)+arrow(570,230,750,330)+
 box(20,330,270,300,'test','template lint|security scan|137-step suite',false,32)+num(40,330,2)+
 box(315,330,270,300,'visit','starter site|opened in a|real browser',false,32)+num(335,330,3)+
 box(610,330,270,300,'portal','types, unit tests|build matches|browser test',false,32)+num(630,330,4)+
 arrow(155,630,420,760)+arrow(450,630,450,760)+arrow(745,630,480,760)+
 box(200,760,500,130,'All green?','then it may merge')+num(160,825,5)+
 `<text x="450" y="980" fill="${MUTED}" font-size="27" text-anchor="middle">Weekly too: CodeQL and Scorecard</text><text x="450" y="1020" fill="${MUTED}" font-size="27" text-anchor="middle">look for security problems.</text><text x="450" y="1090" fill="${MUTED}" font-size="27" text-anchor="middle">Dependabot opens update PRs.</text>`],
'03-branches-stacks': [1020, title('Two branches, two stacks')+
 box(60,120,360,140,'develop','every PR lands here')+num(40,120,1)+box(480,120,360,140,'main','release PRs only')+num(860,120,2)+
 arrow(240,260,240,380)+arrow(660,260,660,380)+
 box(60,380,360,160,'Dev stack','student-hosting-dev|zz- test sites',false,30)+num(40,380,3)+box(480,380,360,160,'Prod stack','student-hosting|real students',false,30)+num(860,380,4)+
 arrow(420,190,480,190)+
 box(250,660,400,150,'hotfix/name','from main, urgent only')+num(210,735,5)+
 arrow(560,660,660,540)+
 `<text x="450" y="900" fill="${MUTED}" font-size="27" text-anchor="middle">After a hotfix, main is merged</text><text x="450" y="940" fill="${MUTED}" font-size="27" text-anchor="middle">back into develop.</text>`],
'04-versions': [1200, title('How a version number moves')+
 box(200,110,500,130,'develop','3.2.0-dev')+num(160,175,1)+arrow(450,240,450,320,'promote.mjs')+
 box(200,320,500,130,'Release PR','3.2.0 everywhere')+num(160,385,2)+arrow(450,450,450,530,'merge')+
 box(200,530,500,130,'main + tag','v3.2.0, frozen')+num(160,595,3)+arrow(450,660,450,740,'same tool')+
 box(200,740,500,130,'develop','3.3.0-dev')+num(160,805,4)+
 `<text x="450" y="960" fill="${MUTED}" font-size="27" text-anchor="middle">One number covers the platform,</text><text x="450" y="1000" fill="${MUTED}" font-size="27" text-anchor="middle">the student kit and the editor package.</text><text x="450" y="1070" fill="${MUTED}" font-size="27" text-anchor="middle">A released kit's hash may never change.</text>`],
'05-trusted-release': [1300, title('A release you can trust')+
 box(200,110,500,120,'Tag v3.1.0','pushed after the release PR')+num(160,170,1)+arrow(450,230,450,290)+
 box(200,290,500,150,'Three refusals','tag = VERSION, on main,|not a -dev version',false,32)+num(160,365,2)+arrow(450,440,450,500)+
 box(200,500,500,120,'Tests again','the whole suite')+num(160,560,3)+arrow(450,620,450,680)+
 box(200,680,500,120,'Build','package + checksums')+num(160,740,4)+arrow(450,800,450,860)+
 box(200,860,500,150,'Prove and sign','provenance attestation|Sigstore signatures',false,32)+num(160,935,5)+arrow(450,1010,450,1070)+
 box(200,1070,500,120,'GitHub Release','files anyone can check')+num(160,1130,6)],
'06-the-week': [1180, title('The release train, one week')+
 box(100,110,700,130,'Monday to Saturday','PRs merge into develop')+num(60,175,1)+
 box(100,280,700,130,'Any day','owner applies develop to dev')+num(60,345,2)+
 box(100,450,700,130,'Thursday night','docs run folds HANDOFF')+num(60,515,3)+
 box(100,620,700,130,'Sunday','release PR, prod apply')+num(60,685,4)+
 box(100,790,700,130,'Emergency only','a hotfix, any day')+num(60,855,5)+
 `<text x="450" y="1020" fill="${MUTED}" font-size="27" text-anchor="middle">One apply to prod a week.</text><text x="450" y="1060" fill="${MUTED}" font-size="27" text-anchor="middle">Late work waits for next Sunday.</text>`],
};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 1 });
for (const [name, [h, body]] of Object.entries(D)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="${h}" font-family="DejaVu Sans, Arial, sans-serif"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${LINE}"/></marker></defs><rect width="900" height="${h}" fill="${BG}"/>${body}</svg>`;
  await page.setViewportSize({ width: 900, height: h });
  await page.setContent(`<html><body style="margin:0;background:${BG}">${svg}</body></html>`);
  await page.screenshot({ path: `${out}/${name}.png`, clip: { x: 0, y: 0, width: 900, height: h } });
}
await browser.close(); console.log('ok');
