// Renders portrait dark diagrams (900px wide) to PNG. Usage: node make.mjs <outdir>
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
'01-account-region-service': [1180, title('Account, region, service')+
 `<rect x="40" y="110" width="820" height="1030" rx="20" fill="none" stroke="${TXT}" stroke-width="4"/>
 <text x="70" y="165" fill="${HEAD}" font-size="34" font-weight="700">AWS account (the bill and the walls)</text>`+num(820,155,1)+
 `<rect x="80" y="210" width="740" height="560" rx="18" fill="none" stroke="${LINE}" stroke-width="3" stroke-dasharray="14 8"/>
 <text x="110" y="262" fill="${HEAD}" font-size="32" font-weight="700">Region us-east-1</text>`+num(780,252,2)+
 box(120,300,300,130,'Lambda','functions')+box(480,300,300,130,'DynamoDB','tables')+box(120,470,300,130,'S3','files')+box(480,470,300,130,'SQS, SNS','queue, alerts')+
 `<text x="450" y="680" fill="${MUTED}" font-size="27" text-anchor="middle">regional services live in one region</text>`+num(450,730,3)+
 `<text x="110" y="840" fill="${HEAD}" font-size="32" font-weight="700">Global (every region)</text>`+num(780,830,4)+
 box(80,880,350,130,'IAM','who may do what')+box(470,880,350,130,'CloudFront','edge, cache')+
 `<text x="450" y="1090" fill="${MUTED}" font-size="27" text-anchor="middle">Route 53 and Budgets are global too</text>`],
'02-who-can-do-what': [1240, title('Who can do what')+
 box(200,120,500,130,'Root user','e-mail sign-in, locked away')+num(160,185,1)+arrow(450,250,450,320,'creates once')+
 box(200,320,500,130,'Your IAM user','laptop profile, with MFA')+num(160,385,2)+arrow(450,450,450,520,'runs setup.mjs')+
 box(200,520,500,130,'CloudFormation','builds the stack')+num(160,585,3)+arrow(450,650,450,720,'gives each function')+
 box(200,720,500,130,'Roles','one per function, narrow')+num(160,785,4)+
 `<line x1="40" y1="920" x2="860" y2="920" stroke="${LINE}" stroke-width="3" stroke-dasharray="10 10"/>
 <text x="450" y="975" fill="${MUTED}" font-size="28" text-anchor="middle">no AWS access below this line</text>`+
 box(200,1020,500,150,'Students','a token, not an AWS key|the portal checks it')+num(160,1095,5)],
'03-one-stack': [1240, title('One template, two stacks')+
 box(250,120,400,130,'template.yaml','in the repository')+num(210,185,1)+arrow(450,250,450,330,'plan')+
 box(150,330,600,150,'Change set','what would change|nothing changes yet')+num(110,405,2)+arrow(450,480,450,560,'apply <plan id>')+
 `<rect x="40" y="560" width="820" height="560" rx="20" fill="none" stroke="${TXT}" stroke-width="4"/>
 <text x="70" y="615" fill="${HEAD}" font-size="32" font-weight="700">One AWS account</text>`+num(820,605,3)+
 box(70,660,370,190,'student-hosting','prod|branch main',false,29)+box(460,660,370,190,'student-hosting-dev','dev|branch develop',false,29)+
 `<text x="450" y="930" fill="${MUTED}" font-size="27" text-anchor="middle">same template, own names,</text><text x="450" y="968" fill="${MUTED}" font-size="27" text-anchor="middle">own secrets and own data</text>`+num(450,1030,4)],
'04-one-request': [1300, title('One visit, step by step')+
 box(250,110,400,120,'Browser','a visitor')+num(210,170,1)+arrow(450,230,450,300)+
 box(200,300,500,130,'CloudFront','address, certificate, cache')+num(160,365,2)+
 arrow(330,430,200,520,'pages')+arrow(570,430,700,520,'/api')+
 box(40,520,330,130,'S3','the built site')+num(40,520,3)+box(530,520,330,130,'API Gateway','HTTP API')+num(860,520,4)+
 arrow(695,650,695,730)+box(530,730,330,160,'Two Lambdas','gateway checks|then sd-&lt;site&gt;',false,32)+num(860,730,5)+arrow(695,890,695,960)+
 box(530,960,330,160,'Class storage','its own API|then DynamoDB',false,32)+num(860,960,6)+
 `<text x="200" y="1190" fill="${MUTED}" font-size="27">Most visits stop at 3:</text><text x="200" y="1230" fill="${MUTED}" font-size="27">a cached page costs almost nothing.</text>`],
'05-money': [1160, title('Where the money goes')+
 box(100,120,700,130,'You pay for use','no servers left running')+num(60,185,1)+
 box(100,300,330,140,'Requests','Lambda, API')+box(470,300,330,140,'Data out','CloudFront')+
 box(100,480,330,140,'Storage','S3, DynamoDB')+box(470,480,330,140,'Always on','KMS key, alarms')+num(60,470,2)+
 arrow(450,640,450,720)+box(100,720,700,150,'Budget + alarms','e-mail at 80%|a budget warns, it never stops')+num(60,795,3)+
 box(100,920,700,150,'AI is billed elsewhere','OpenRouter or Gemini, capped per student')+num(60,995,4)],
'06-the-move': [1200, title('Moving to a new account')+
 box(60,140,340,190,'Old account','prod 2.20.0|ends 31 Dec')+box(500,140,340,190,'New account','dev stack now|prod from 27 Dec')+
 arrow(400,235,500,235)+num(450,190,1)+
 box(150,420,600,150,'transfer','install, copy data, verify')+num(110,495,2)+arrow(450,570,450,650)+
 box(150,650,600,150,'DNS switch','deploy.&lt;root&gt; and *.&lt;root&gt;')+num(110,725,3)+arrow(450,800,450,880)+
 box(150,880,600,150,'Students','npm run trust, publish again')+num(110,955,4)+
 `<text x="450" y="1120" fill="${MUTED}" font-size="27" text-anchor="middle">The old platform stays live until DNS moves.</text>`],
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
