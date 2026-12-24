// HUD.js – minimal survival HUD built in JS (no index.html edits needed):
// health + stamina bars, noise meter, resource counter, interaction prompt with progress ring,
// loot / warning toasts, damage vignette and a death screen.

import { shortName } from './Survivors.js';   // v2.9.7

const CSS = `
#p2hud { position: fixed; inset: 0; pointer-events: none; z-index: 6; font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2; }
#p2hud.hidden { opacity: 0; }
.p2-vitals { position: absolute; left: 22px; bottom: 22px; width: 230px; display: grid; gap: 8px; }
.p2-row { display: grid; grid-template-columns: 62px 1fr 30px; align-items: center; gap: 8px; font-size: 10px; letter-spacing: .22em; text-transform: uppercase; color: rgba(233,225,210,.6); }
.p2-row b { font: 600 11px ui-monospace, monospace; color: #e9e1d2; text-align: right; letter-spacing: 0; }
.p2-track { height: 6px; background: rgba(0,0,0,.5); border: 1px solid rgba(255,255,255,.12); overflow: hidden; }
.p2-fill { height: 100%; transform-origin: left; transition: transform .15s linear; }
.p2-health .p2-fill { background: linear-gradient(90deg, #7d1f17, #c8432f); }
.p2-health.low .p2-fill { animation: p2pulse .8s ease-in-out infinite; }
.p2-stam .p2-fill { background: linear-gradient(90deg, #a88a4f, #e3c98c); }
.p2-stam.exhausted .p2-fill { background: #b5523b; }
@keyframes p2pulse { 50% { filter: brightness(1.8); } }
.p2-res { position: absolute; left: 22px; top: 18px; display: flex; gap: 16px; font-size: 10px; letter-spacing: .22em; text-transform: uppercase; color: rgba(233,225,210,.6); }
.p2-res div { display: flex; align-items: baseline; gap: 6px; }
.p2-res b { font: 700 16px ui-monospace, monospace; color: #e9e1d2; letter-spacing: 0; transition: color .3s; }
.p2-res b.bump { color: #e3c98c; }
.p2-res svg { width: 14px; height: 14px; align-self: center; opacity: .75; }
.p2-noise { position: absolute; left: 50%; top: calc(50% + 34px); transform: translateX(-50%); display: flex; gap: 3px; align-items: flex-end; opacity: 0; transition: opacity .25s; }
.p2-noise i { display: block; width: 4px; background: rgba(233,225,210,.85); border-radius: 1px; }
.p2-noise.loud i.on { background: #e0703f; }
.p2-noise i:not(.on) { opacity: .18; }
.p2-noise span { font-size: 9px; letter-spacing: .25em; margin-left: 6px; color: rgba(233,225,210,.7); text-transform: uppercase; }
.p2-prompt { position: absolute; left: 50%; top: calc(50% + 58px); transform: translateX(-50%); text-align: center; font-size: 12px; letter-spacing: .08em; opacity: 0; transition: opacity .2s; text-shadow: 0 1px 3px #000; }
.p2-prompt.show { opacity: 1; }
.p2-prompt .sub { font-size: 11px; color: rgba(233,225,210,.6); margin-top: 3px; }
.p2-prompt kbd { border: 1px solid rgba(233,225,210,.5); border-bottom-width: 2px; border-radius: 3px; padding: 0 5px; font: 600 10px ui-monospace, monospace; }
.p2-ring { position: absolute; left: 50%; top: 50%; width: 46px; height: 46px; transform: translate(-50%, -50%) rotate(-90deg); opacity: 0; transition: opacity .15s; }
.p2-ring.show { opacity: 1; }
.p2-ring circle { fill: none; stroke-width: 3; }
.p2-ring .bg { stroke: rgba(0,0,0,.45); }
.p2-ring .fg { stroke: #e3c98c; stroke-linecap: round; }
.p2-ring.fast .fg { stroke: #e0703f; }
.p2-toasts { position: absolute; right: 22px; bottom: 90px; display: grid; gap: 6px; justify-items: end; }
.p2-toast { background: rgba(14,12,10,.72); border-left: 3px solid #e3c98c; padding: 7px 12px; font-size: 12px; letter-spacing: .05em; animation: p2toast 3.2s ease forwards; }
.p2-toast.danger { border-color: #e0703f; color: #ffd9c4; font-weight: 600; }
@keyframes p2toast { 0% { opacity: 0; transform: translateX(14px); } 8%, 80% { opacity: 1; transform: none; } 100% { opacity: 0; } }
.p2-blood { position: absolute; inset: 0; background: radial-gradient(ellipse at center, transparent 45%, rgba(120,8,4,.75) 100%); opacity: 0; transition: opacity .5s; }
.p2-dead { position: fixed; inset: 0; z-index: 30; display: grid; place-content: center; gap: 14px; text-align: center; background: rgba(40,3,2,.72);
  opacity: 0; pointer-events: none; transition: opacity 1.2s; font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2; cursor: pointer; }
.p2-dead.show { opacity: 1; pointer-events: auto; }
.p2-dead h2 { margin: 0; font-size: 34px; letter-spacing: .35em; text-transform: uppercase; }
.p2-dead p { margin: 0; color: rgba(233,225,210,.65); letter-spacing: .2em; font-size: 12px; text-transform: uppercase; }
/* v2.9.7: tabbed Community menu – one column; the title, tab bar and footer stay put and only the open tab scrolls */
.p3-panel.p9-tabbed, body.touch .p3-panel.p9-tabbed { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto minmax(0, 1fr) auto; gap: 8px; overflow: hidden; width: min(760px, 100vw); box-sizing: border-box; }
.p3-panel.p9-tabbed > .p9-pane { display: none; overflow-y: auto; overflow-x: hidden; min-height: 0; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding-right: 4px; }
.p3-panel.p9-tabbed > .p9-pane.on { display: block; }
.p9-tabs { display: flex; flex-wrap: wrap; gap: 4px; } .p9-tabs::-webkit-scrollbar { display: none; }
.p9-tab { flex: 1 1 auto; min-height: 42px; padding: 8px 12px; border: 1px solid rgba(233,225,210,.2); background: rgba(233,225,210,.05); color: #e9e1d2; font: 600 12px "Segoe UI", system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase; cursor: pointer; pointer-events: auto; white-space: nowrap; }
.p9-tab.on { background: rgba(201,162,92,.28); border-color: #c9a25c; color: #fff; }
.p3-panel.p9-tabbed * { min-width: 0; } .p3-panel.p9-tabbed .p3-btn { white-space: normal; overflow-wrap: anywhere; }
.p3-panel.p9-tabbed .p3-card .top { flex-wrap: wrap; } .p3-panel.p9-tabbed .p6-btns { flex-wrap: wrap; } .p3-panel.p9-tabbed select { max-width: 100%; }
.p3-panel.p9-tabbed .p3-card .stats { grid-template-columns: 52px minmax(0, 1fr) 46px; } .p3-panel.p9-tabbed .p3-stock { flex-wrap: wrap; }
.p3-panel.p9-tabbed h2 { flex-wrap: wrap; gap: 2px 10px; } .p3-panel.p9-tabbed .p3-foot { flex-wrap: wrap; gap: 6px; }
body.touch .p3-panel.p9-tabbed { height: 100vh; max-height: 100vh; width: 100vw; padding: 8px 10px; gap: 6px; } body.touch .p9-tab { min-height: 40px; padding: 6px 10px; font-size: 11px; }
@media (max-width: 520px) { .p9-tab .n { display: none; } }
@media (max-width: 640px) { .p3-panel.p9-tabbed { height: 100vh; max-height: 100vh; padding: 10px; } .p3-panel.p9-tabbed > .p9-pane.on { overflow-y: auto; } .p9-tab { padding: 8px 8px; font-size: 11px; letter-spacing: .06em; } }
@media (max-height: 430px) { .p3-panel.p9-tabbed h2 { font-size: 12px; } .p3-panel.p9-tabbed .p3-foot span { display: none; } }
/* v2.9.7: the recruit card is one column, sized to its content – no empty right half, no sideways scroll, buttons wrap */
.p9-recruit .p3-panel, body.touch .p9-recruit .p3-panel { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; width: min(440px, 94vw); box-sizing: border-box; height: auto; max-height: 92vh; overflow-x: hidden; overflow-y: auto; }
.p9-recruit .p3-panel > div:not(.p3-foot):not(.x) { overflow: visible; padding-right: 0; }
.p9-recruit .p3-btn, .p9-run .p3-btn { white-space: normal; overflow-wrap: anywhere; line-height: 1.3; text-align: center; }
.p9-recruit h2 { flex-wrap: wrap; gap: 4px 10px; } .p9-recruit .bio, .p9-recruit .td { overflow-wrap: anywhere; }
`;

// ---- Phase 3 styles -------------------------------------------------------------------
const CSS3 = `
.p2-track { position: relative; }
.p3-cap { position: absolute; top: 0; right: 0; height: 100%; background: repeating-linear-gradient(135deg, rgba(255,255,255,.10) 0 3px, rgba(0,0,0,.35) 3px 6px); }
.p3-who { font-size: 13px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #e9e1d2; display: flex; align-items: baseline; gap: 8px; }
.p3-who em { font-style: normal; font-weight: 600; font-size: 10px; letter-spacing: .2em; color: #c9a25c; }
.p3-status { display: flex; gap: 12px; font-size: 10px; letter-spacing: .18em; text-transform: uppercase; color: rgba(233,225,210,.55); }
.p3-status b { color: #e9e1d2; font: 600 11px ui-monospace, monospace; letter-spacing: 0; }
.p3-status .bad b { color: #e0703f; }
.p3-status .torch.on b { color: #ffe9b0; }
.p3-ruck { display: none; padding: 6px 9px; background: rgba(90,60,20,.55); border-left: 3px solid #c9a25c; font-size: 11px; letter-spacing: .08em; }
.p3-ruck.show { display: block; }
.p3-clock { position: absolute; left: 50%; top: 14px; transform: translateX(-50%); font-size: 11px; letter-spacing: .3em; text-transform: uppercase; color: rgba(233,225,210,.75); text-shadow: 0 1px 3px #000; }
.p3-clock b { font: 700 13px ui-monospace, monospace; letter-spacing: .05em; color: #e9e1d2; margin: 0 6px; }
.p3-clock .night { color: #8fa4d8; }
.p3-scare { position: fixed; inset: 0; z-index: 25; pointer-events: none; opacity: 0; background: radial-gradient(ellipse at center, rgba(255,240,230,.18) 0%, rgba(140,0,0,.65) 100%); }
.p3-scare.go { animation: p3scare .7s ease-out forwards; }
@keyframes p3scare { 0% { opacity: 1; } 10% { opacity: .55; } 18% { opacity: .9; } 100% { opacity: 0; } }
.p3-banner { position: fixed; left: 50%; top: 28%; transform: translateX(-50%); z-index: 7; text-align: center; pointer-events: none; opacity: 0; font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2; text-shadow: 0 2px 12px #000; }
.p3-banner.go { animation: p3banner 5.5s ease forwards; }
.p3-banner h3 { margin: 0 0 8px; font-size: 30px; letter-spacing: .45em; text-transform: uppercase; }
.p3-banner p { margin: 2px 0; font-size: 12px; letter-spacing: .12em; color: rgba(233,225,210,.8); }
@keyframes p3banner { 0% { opacity: 0; } 10%, 75% { opacity: 1; } 100% { opacity: 0; } }

/* Community & Base menu */
.p3-menu { position: fixed; inset: 0; z-index: 28; display: none; place-items: center; background: rgba(8,7,6,.82); backdrop-filter: blur(4px);
  font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2; }
.p3-menu.show { display: grid; }
.p3-panel { width: min(1060px, 94vw); max-height: 92vh; overflow: auto; display: grid; grid-template-columns: 1.15fr 1fr; gap: 26px; padding: 26px 30px; background: rgba(22,19,16,.92); border: 1px solid rgba(233,225,210,.12); }
.p3-panel h2 { grid-column: 1 / -1; margin: 0; font-size: 18px; letter-spacing: .35em; text-transform: uppercase; display: flex; justify-content: space-between; align-items: baseline; }
.p3-panel h2 small { font-size: 11px; letter-spacing: .2em; color: rgba(233,225,210,.55); }
.p3-panel h4 { margin: 0 0 10px; font-size: 11px; letter-spacing: .3em; text-transform: uppercase; color: #c9a25c; }
.p3-card { padding: 12px 14px; margin-bottom: 10px; background: rgba(255,255,255,.03); border: 1px solid rgba(233,225,210,.08); border-left: 3px solid rgba(233,225,210,.2); }
.p3-card.active { border-left-color: #c9a25c; background: rgba(201,162,92,.08); }
.p3-card.kia { opacity: .45; border-left-color: #7d1f17; }
.p3-card .top { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
.p3-card .nm { font-weight: 700; letter-spacing: .08em; }
.p3-card .tr { font-size: 10px; letter-spacing: .2em; text-transform: uppercase; color: #c9a25c; }
.p3-card .bio, .p3-card .td { font-size: 11px; color: rgba(233,225,210,.55); margin-top: 3px; }
.p3-card .stats { display: grid; grid-template-columns: 56px 1fr 52px; gap: 4px 8px; align-items: center; font-size: 10px; letter-spacing: .15em; text-transform: uppercase; color: rgba(233,225,210,.55); margin-top: 8px; }
.p3-card .stats b { font: 600 10px ui-monospace, monospace; color: #e9e1d2; text-align: right; letter-spacing: 0; }
.p3-mini { position: relative; height: 5px; background: rgba(0,0,0,.5); }
.p9-stars { color: #e3c98c; letter-spacing: 1px; font-size: 11px; white-space: nowrap; } .p9-stars i { color: rgba(233,225,210,.18); font-style: normal; }   /* v2.9 skills */
.p9-comm .p6-btns .p3-btn { min-width: 38px; }
.p9-choices { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; } .p9-choices .p3-btn { padding: 12px; font-size: 14px; }   /* v2.9.1 recruit card */
.p9-riskbtns { flex-wrap: wrap; gap: 6px; margin-top: 4px; } .p9-run { margin-top: 6px; border-color: rgba(227,201,140,.45); }   /* v2.9.5 */
.p9-row { flex-direction: row; } .p9-row .p3-btn { flex: 1; padding: 10px 6px; font-size: 12px; }
.p9-job select { font: inherit; font-size: 14px; padding: 6px 8px; margin-left: 4px; background: rgba(0,0,0,.45); color: #e9e1d2; border: 1px solid rgba(233,225,210,.35); border-radius: 6px; max-width: 72%; }   /* v2.9.2 job picker */
.p3-mini i { position: absolute; left: 0; top: 0; height: 100%; }
.p3-mini .cap { right: 0; left: auto; background: repeating-linear-gradient(135deg, rgba(255,255,255,.1) 0 3px, rgba(0,0,0,.35) 3px 6px); }
.p3-btn { pointer-events: auto; cursor: pointer; border: 1px solid rgba(233,225,210,.3); background: rgba(233,225,210,.06); color: #e9e1d2; padding: 6px 12px;
  font: 600 10px "Segoe UI", system-ui, sans-serif; letter-spacing: .2em; text-transform: uppercase; }
.p3-btn:hover:not([disabled]) { background: rgba(201,162,92,.25); border-color: #c9a25c; }
.p3-btn[disabled] { opacity: .4; cursor: default; }
.p3-stock { display: flex; gap: 18px; margin-bottom: 14px; font-size: 10px; letter-spacing: .2em; text-transform: uppercase; color: rgba(233,225,210,.55); }
.p3-stock b { display: block; font: 700 20px ui-monospace, monospace; color: #e9e1d2; letter-spacing: 0; }
.p3-fac .pips { display: flex; gap: 4px; margin-top: 6px; }
.p3-fac .pips i { width: 22px; height: 5px; background: rgba(255,255,255,.12); }
.p3-fac .pips i.on { background: #c9a25c; }
.p3-note { font-size: 11px; color: rgba(233,225,210,.6); line-height: 1.5; margin-top: 8px; }
.p3-note.warn { color: #e0a070; }
.p3-btn { white-space: nowrap; }   /* v2.5: MOVE HERE / UPGRADE · 8 MATS never wrap onto two lines */
.p3-card .top > div:first-child { min-width: 0; }
.p3-card .top .p6-btns { flex-shrink: 0; }
/* v2.5: the two panes scroll on their own (no empty left pane while the long right one scrolls); the footer stays put */
.p3-panel { grid-template-rows: auto minmax(0, 1fr) auto; overflow: hidden; }
.p3-panel > div:not(.p3-foot) { overflow-y: auto; min-height: 0; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding-right: 6px; scrollbar-width: thin; }
body.touch .p3-panel { width: 98vw; max-height: 96vh; height: 96vh; padding: 10px 14px; gap: 10px 16px; }
body.touch .p3-panel h2 { font-size: 14px; letter-spacing: .25em; } body.touch .p3-panel h4 { margin-bottom: 6px; font-size: 10px; }
body.touch .p3-card { padding: 8px 10px; margin-bottom: 7px; } body.touch .p3-card .bio, body.touch .p3-card .td { font-size: 10px; }
body.touch .p3-stock b { font-size: 16px; } body.touch .p3-foot { padding-top: 8px; }
@media (max-width: 640px) { .p3-panel { grid-template-columns: 1fr; grid-template-rows: auto auto auto auto; overflow: auto; } .p3-panel > div:not(.p3-foot) { overflow: visible; } }
.p3-foot { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; gap: 12px; border-top: 1px solid rgba(233,225,210,.1); padding-top: 14px; font-size: 11px; color: rgba(233,225,210,.6); }

/* KIA / game over */
.p3-kia { position: fixed; inset: 0; z-index: 32; display: none; place-content: center; text-align: center; gap: 16px; font-family: "Segoe UI", system-ui, sans-serif; color: #e9e1d2;
  background: radial-gradient(ellipse at center, rgba(60,4,2,.88) 0%, rgba(5,0,0,.97) 75%); }
.p3-kia.show { display: grid; animation: p3fade 1.6s ease; }
@keyframes p3fade { from { opacity: 0; } to { opacity: 1; } }
.p3-kia .tag { font-size: 12px; letter-spacing: .6em; color: #c8432f; text-transform: uppercase; }
.p3-kia h1 { margin: 0; font-size: clamp(30px, 6vw, 64px); letter-spacing: .18em; text-transform: uppercase; }
.p3-kia .sub { font-size: 12px; letter-spacing: .25em; color: rgba(233,225,210,.6); text-transform: uppercase; }
.p3-kia .pick { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; margin-top: 18px; }
.p3-kia .pick .p3-btn { padding: 12px 18px; font-size: 11px; }
`;

// ---- Phase 4 styles -------------------------------------------------------------------
const CSS4 = `
.p4-veh { position: absolute; right: 22px; bottom: 22px; width: 220px; display: none; gap: 7px; padding: 12px 14px; background: rgba(14,12,10,.6); border-left: 3px solid #c9a25c; }
.p4-veh.show { display: grid; }
.p4-veh .spd { font: 700 30px ui-monospace, monospace; line-height: 1; }
.p4-veh .spd small { font-size: 11px; letter-spacing: .2em; color: rgba(233,225,210,.6); margin-left: 6px; }
.p4-veh .row { display: grid; grid-template-columns: 64px 1fr 36px; gap: 8px; align-items: center; font-size: 10px; letter-spacing: .2em; text-transform: uppercase; color: rgba(233,225,210,.6); }
.p4-veh .row b { font: 600 11px ui-monospace, monospace; color: #e9e1d2; text-align: right; letter-spacing: 0; }
.p4-veh .bar { height: 5px; background: rgba(0,0,0,.5); } .p4-veh .bar i { display: block; height: 100%; transform-origin: left; }
.p4-veh .fuel i { background: #d9b45a; } .p4-veh .cond i { background: #9aa38a; } .p4-veh .low i { background: #e0703f; }
.p4-veh .keys { font-size: 10px; color: rgba(233,225,210,.45); letter-spacing: .08em; }
.p4-saved { position: absolute; right: 18px; top: 32px; font-size: 10px; letter-spacing: .3em; text-transform: uppercase; color: rgba(233,225,210,.6); opacity: 0; transition: opacity .6s; }
.p4-saved.show { opacity: 1; }
canvas.p4-scream { filter: blur(2.5px) saturate(1.4) contrast(1.15); transition: filter .15s; }
canvas { transition: filter .9s; }
.p4-red { position: fixed; inset: 0; pointer-events: none; z-index: 24; opacity: 0; background: radial-gradient(ellipse at center, transparent 30%, rgba(160,20,10,.55) 100%); transition: opacity .9s; }
.p4-red.on { opacity: 1; transition: opacity .1s; }
/* touch layout: keep thumbs free, nothing overlapping in landscape */
body.touch .p2-vitals { left: 14px; top: 44px; bottom: auto; width: 190px; gap: 5px; }
body.touch .p2-res { left: 14px; top: 10px; gap: 12px; }
body.touch .p2-res div { font-size: 0; gap: 5px; }   /* Phase 5: icons + numbers only on phones */
body.touch .p2-res b { font-size: 15px; }
body.touch .p2-toasts { right: 14px; top: 72px; bottom: auto; }
body.touch .p4-veh { right: auto; left: 50%; transform: translateX(-50%); top: 10px; bottom: auto; width: 250px; padding: 8px 12px; }
body.touch .p4-veh .keys { display: none; }
body.touch .p2-prompt { top: calc(50% + 40px); }
body.touch .p3-clock { top: 46px; left: auto; right: calc(3% + 132px); transform: none; font-size: 10px; letter-spacing: .12em; }
body.touch .p3-clock b { font-size: 12px; margin: 0 3px; }
body.touch #fps { display: none; }
body.touch.driving .p3-clock { display: none; }

/* ---- v2.5 HUD layout pass: three columns that never overlap (positions set by HUD.#layout) ----------------------- */
/* left column: resources → vitals → follower → objective dock (personal quest + contract pills) */
#p2hud .hud-dock { position: absolute; left: 22px; top: 60px; width: 300px; display: grid; gap: 5px; align-content: start; pointer-events: none; }
body.touch #p2hud .hud-dock { left: 14px; width: 206px; }
#p2hud .hud-dock > #questpill, #p2hud .hud-dock > #contractpill { position: static !important; max-width: none !important; margin: 0; top: auto !important; left: auto !important; }
#p2hud .hud-dock > #questpill:not(.show) { display: none; }
body.touch #p2hud .hud-dock > #questpill, body.touch #p2hud .hud-dock > #contractpill { font-size: 10px; padding: 4px 7px; line-height: 1.3;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
body.touch #p2hud .hud-dock > #contractpill:not(.show) { display: none; }
/* compact: one line each, ellipsis */
#p2hud .hud-dock.compact > #questpill, #p2hud .hud-dock.compact > #contractpill { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; -webkit-line-clamp: unset; }
#p2hud .hud-dock.compact > #questpill:not(.show), #p2hud .hud-dock.compact > #contractpill:not(.show) { display: none; }
#p2hud .hud-dock.compact small, #p2hud .hud-dock.compact br { display: none; }
#p2hud .hud-dock.compact #contractpill span::before { content: ' · '; }
/* tiny: the column is full – one chip that says how many objectives are running */
#p2hud .hud-dock .chip { display: none; font: 600 10px "Segoe UI", system-ui, sans-serif; color: #f0e6cc; background: rgba(18,16,12,.62); border: 1px solid rgba(220,190,120,.45); border-radius: 4px; padding: 3px 7px; width: max-content; }
#p2hud .hud-dock.tiny > #questpill, #p2hud .hud-dock.tiny > #contractpill { display: none !important; }
#p2hud .hud-dock.tiny .chip { display: block; }
/* the who-line never wraps (MARCUS REYES · MECHANIC on one line) */
.p3-who { white-space: nowrap; overflow: hidden; }
.p3-who .p3-name { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.p3-status { flex-wrap: wrap; row-gap: 2px; }
/* follower block: a short bar, never wider than the column */
#p2hud .p6-fol { max-width: 230px; } body.touch #p2hud .p6-fol { width: 170px; max-width: 170px; bottom: auto; }
#p2hud .p6-fol .bar { width: 100%; max-width: 150px; } body.touch #p2hud .p6-fol .bar { max-width: 120px; }
/* centre column: everything is centred in the free band between the left column and the right-hand controls */
body.touch .p3-clock { right: auto; transform: translateX(-50%); white-space: nowrap; }
body.touch .p2-toasts { right: auto; bottom: auto; justify-items: center; transform: translateX(-50%); }
body.touch .p2-toast { font-size: 11px; padding: 5px 9px; max-width: 100%; white-space: normal; text-align: center; }
body.touch .p2-toasts .p2-toast:nth-last-child(n+3) { display: none; }   /* at most the two newest on a phone */
body.touch .p2-toasts.one .p2-toast:nth-last-child(n+2) { display: none; }   /* …or just the newest when the centre is busy */
body.touch .p3-who { font-size: 12px; letter-spacing: .06em; } body.touch .p3-who em { letter-spacing: .12em; font-size: 9px; }
.p2-toasts { max-width: min(380px, 42vw); }
.p3-banner { max-width: min(760px, 92vw); }
.p3-banner h3 { font-size: clamp(18px, 3.6vw, 30px); letter-spacing: clamp(.12em, 1vw, .45em); line-height: 1.15; overflow-wrap: anywhere; }
body.touch .p3-banner h3 { font-size: clamp(15px, 3.4vw, 24px); letter-spacing: .18em; margin-bottom: 4px; }
body.touch .p3-banner p { font-size: 10px; margin: 1px 0; }
.p6-sub { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; }
body.touch .p6-sub { -webkit-line-clamp: 3; }
.p6-sub.l2 { -webkit-line-clamp: 2 !important; } .p6-sub.l1 { -webkit-line-clamp: 1 !important; }
.p3-banner.short p { display: none; }
/* driving telemetry on a phone: one tidy strip at the top centre (no clipped 65% / 100% / DARK on the right edge) */
body.touch .p4-veh { top: 6px; left: 50%; right: auto; bottom: auto; transform: translateX(-50%); width: auto; padding: 4px 10px; gap: 4px 12px;
  grid-template-columns: auto auto auto; grid-auto-flow: column; grid-template-rows: auto auto; align-items: center; border-left-width: 2px; }
body.touch .p4-veh .spd { grid-row: 1 / 3; font-size: 22px; } body.touch .p4-veh .spd small { font-size: 9px; margin-left: 3px; letter-spacing: .1em; }
body.touch .p4-veh .row { grid-template-columns: max-content 44px max-content; gap: 5px; font-size: 9px; letter-spacing: .06em; white-space: nowrap; overflow: visible; }   /* v2.5c: labels size to their text (SF caps clipped in a 30 px column) */
body.touch .p4-veh.tight .row:not(.fuel):not(.cond) { display: none; }   /* narrowest phones: speed, fuel, body only */
body.touch .p3-clock.tight .ph { display: block; font-size: 9px; text-align: center; margin-top: 1px; }
body.touch .p3-clock.tight { line-height: 1.1; }
body.touch .p4-veh .row b { font-size: 10px; min-width: 32px; }
/* v2.6: FUEL / BODY – fixed columns: the bar is clipped to its own cell and the percentage gets a right-aligned slot of
   its own (iOS' wider SF Mono "100%" used to run back over the bar end) */
.p4-veh .row.fuel, .p4-veh .row.cond { grid-template-columns: max-content 44px 4.2ch !important; column-gap: 7px; }
.p4-veh .bar { overflow: hidden; contain: paint; min-width: 0; }
.p4-veh .row.fuel b, .p4-veh .row.cond b { min-width: 0; width: 4.2ch; text-align: right; font-variant-numeric: tabular-nums; }
body:not(.touch) .p4-veh .row.fuel, body:not(.touch) .p4-veh .row.cond { grid-template-columns: 64px 1fr 4.6ch !important; }
.p3-banner.compact p:not(:first-of-type) { display: none; }
/* v2.6: last resort on a small phone – the banner becomes one short line, and a clamped radio line keeps its words */
.p3-banner.tiny h3 { font-size: 15px !important; letter-spacing: .14em !important; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 0 !important; }
.p3-banner.tiny p { display: none; }
.p6-sub.l1 b, .p6-sub.l2 b { display: inline !important; margin-right: .6em; }
.p6-sub.wait { visibility: hidden; }
body.touch .p4-veh .row:not(.fuel):not(.cond) { grid-template-columns: auto auto; } body.touch .p4-veh .row:not(.fuel):not(.cond) > span:first-child { display: none; }
.p4-veh .row b { min-width: 36px; white-space: nowrap; }
/* v2.5c: the noise meter sat 34 px under the crosshair – on a phone that is the prompt's row (40 px), so the orange bars
   flared in the middle of "Use — Talk to …"; while driving it lit up constantly in the windscreen. Now: beside the reticle
   on foot (touch), and down by the bottom edge while driving (any device). */
body.touch .p2-noise { left: calc(50% + 24px); top: calc(50% - 9px); transform: none; }
body.touch .p2-noise span { font-size: 8px; letter-spacing: .18em; margin-left: 4px; }
body.driving .p2-noise { left: 22px; top: auto; bottom: 22px; transform: none; }   /* v2.6: off the steering wheel (bottom centre of the cab view) */
body.touch.driving .p2-noise { left: calc(4% + 4px); bottom: calc(10% + 96px); }     /* v2.6: above the ◀ ▶ steering pads, clear of the wheel */
body.driving .p2-noise:not(.loud) { filter: saturate(.6); }
/* v2.5c: SAVED sat at right 18 / top 32 – under the touch menu button. On touch #layout() puts it below the minimap. */
.p4-saved { white-space: nowrap; pointer-events: none; }
body.touch .p4-saved { top: 140px; right: 3%; padding: 2px 7px; border-radius: 3px; background: rgba(14,12,10,.55); color: rgba(233,225,210,.8); letter-spacing: .22em; font-size: 9px; }
`;

const ICONS = {
  food: '<svg viewBox="0 0 16 16"><rect x="3" y="4" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 7h10" stroke="currentColor" stroke-width="1.2"/><ellipse cx="8" cy="4" rx="5" ry="1.4" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
  meds: '<svg viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 5v6M5 8h6" stroke="currentColor" stroke-width="2"/></svg>',
  ammo: '<svg viewBox="0 0 16 16"><path d="M4 13V7l1.5-3L7 7v6zM9 13V7l1.5-3L12 7v6z" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  fuel: '<svg viewBox="0 0 16 16"><path d="M3 3h7l3 3v8H3z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 6h4" stroke="currentColor" stroke-width="1.2"/></svg>',
  materials: '<svg viewBox="0 0 16 16"><path d="M2 12l6-8 6 8z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 12V9h6v3" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
};

export class HUD {
  constructor(game, controller) {
    this.game = game; this.controller = controller;
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    const old = document.getElementById('stamina'); if (old) old.style.display = 'none'; // Phase 1 bar replaced

    const root = document.createElement('div'); root.id = 'p2hud'; root.className = 'hidden';
    root.innerHTML = `
      <div class="p2-blood"></div>
      <div class="p2-res">
        <div title="Food">${ICONS.food}FOOD <b data-r="food">0</b></div>
        <div title="Meds">${ICONS.meds}MEDS <b data-r="meds">0</b></div>
        <div title="Materials">${ICONS.materials}MATS <b data-r="materials">0</b></div>
        <div title="Fuel">${ICONS.fuel}FUEL <b data-r="fuel">0</b></div>
        <div title="9mm ammo">${ICONS.ammo}AMMO <b data-r="ammo">0</b></div>
      </div>
      <div class="p2-vitals">
        <div class="p2-row p2-health"><span>Health</span><div class="p2-track"><div class="p2-fill"></div></div><b>100</b></div>
        <div class="p2-row p2-stam"><span>Stamina</span><div class="p2-track"><div class="p2-fill"></div></div><b>100</b></div>
      </div>
      <div class="p2-noise"><i style="height:4px"></i><i style="height:7px"></i><i style="height:10px"></i><i style="height:13px"></i><i style="height:16px"></i><span>noise</span></div>
      <svg class="p2-ring" viewBox="0 0 46 46"><circle class="bg" cx="23" cy="23" r="19"/><circle class="fg" cx="23" cy="23" r="19" stroke-dasharray="119.4" stroke-dashoffset="119.4"/></svg>
      <div class="p2-prompt"><div class="main"></div><div class="sub"></div></div>
      <div class="p2-toasts"></div>
      <div class="hud-dock"><div class="chip"></div></div>`;
    document.body.appendChild(root);
    this.root = root;
    this.el = {
      blood: root.querySelector('.p2-blood'),
      hp: root.querySelector('.p2-health'), hpFill: root.querySelector('.p2-health .p2-fill'), hpNum: root.querySelector('.p2-health b'),
      st: root.querySelector('.p2-stam'), stFill: root.querySelector('.p2-stam .p2-fill'), stNum: root.querySelector('.p2-stam b'),
      noise: root.querySelector('.p2-noise'), noiseBars: [...root.querySelectorAll('.p2-noise i')], noiseLabel: root.querySelector('.p2-noise span'),
      ring: root.querySelector('.p2-ring'), ringFg: root.querySelector('.p2-ring .fg'),
      prompt: root.querySelector('.p2-prompt'), promptMain: root.querySelector('.p2-prompt .main'), promptSub: root.querySelector('.p2-prompt .sub'),
      toasts: root.querySelector('.p2-toasts'),
      dock: root.querySelector('.hud-dock'), chip: root.querySelector('.hud-dock .chip'),
    };
    this._layT = 0;
    addEventListener('resize', () => { this._layT = 0; });

    this.dead = document.createElement('div'); this.dead.className = 'p2-dead';
    this.dead.innerHTML = '<h2>You were bitten</h2><p>Click to try again</p>';
    document.body.appendChild(this.dead);

    // ---- Phase 3 UI --------------------------------------------------------------------
    const s3 = document.createElement('style'); s3.textContent = CSS3; document.head.appendChild(s3);
    const vit = root.querySelector('.p2-vitals');
    vit.insertAdjacentHTML('afterbegin', `
      <div class="p3-who"><span class="p3-name">—</span><em class="p3-trait"></em></div>
      <div class="p3-ruck"></div>`);
    vit.insertAdjacentHTML('beforeend', `
      <div class="p3-status"><span class="dur">Crowbar <b>100%</b></span><span class="torch">Torch <b>off</b></span><span class="thr" style="display:none">Molotov <b>0</b></span></div>`);
    for (const tr of root.querySelectorAll('.p2-health .p2-track, .p2-stam .p2-track')) tr.insertAdjacentHTML('beforeend', '<div class="p3-cap"></div>');
    root.insertAdjacentHTML('beforeend', '<div class="p3-clock">Day <b class="d">1</b> <b class="t">16:30</b> <span class="ph">Day</span></div>');
    Object.assign(this.el, {
      name: root.querySelector('.p3-name'), trait: root.querySelector('.p3-trait'), ruck: root.querySelector('.p3-ruck'),
      dur: root.querySelector('.p3-status .dur'), durB: root.querySelector('.p3-status .dur b'),
      torch: root.querySelector('.p3-status .torch'), torchB: root.querySelector('.p3-status .torch b'),
      thr: root.querySelector('.p3-status .thr'), thrB: root.querySelector('.p3-status .thr b'),
      hpCap: root.querySelector('.p2-health .p3-cap'), stCap: root.querySelector('.p2-stam .p3-cap'),
      clockD: root.querySelector('.p3-clock .d'), clockT: root.querySelector('.p3-clock .t'), clockP: root.querySelector('.p3-clock .ph'),
    });
    this.scareEl = document.createElement('div'); this.scareEl.className = 'p3-scare'; document.body.appendChild(this.scareEl);
    this.bannerEl = document.createElement('div'); this.bannerEl.className = 'p3-banner'; document.body.appendChild(this.bannerEl);
    this.menuEl = document.createElement('div'); this.menuEl.className = 'p3-menu'; document.body.appendChild(this.menuEl);
    this.kiaEl = document.createElement('div'); this.kiaEl.className = 'p3-kia'; document.body.appendChild(this.kiaEl);
    this.info = { flashlight: false, clock: '16:30', day: 1, phase: 'Day' };

    // ---- Phase 4 UI --------------------------------------------------------------------
    const s4 = document.createElement('style'); s4.textContent = CSS4; document.head.appendChild(s4);
    root.insertAdjacentHTML('beforeend', `
      <div class="p4-veh">
        <div class="spd">0<small>km/h</small></div>
        <div class="row fuel"><span>Fuel</span><div class="bar"><i></i></div><b>0%</b></div>
        <div class="row cond"><span>Body</span><div class="bar"><i></i></div><b>0%</b></div>
        <div class="row"><span>Bed</span><span class="bed" style="color:#e9e1d2">0/4</span><b class="hl">off</b></div>
        <div class="keys">WASD drive · Space brake · F lights · C camera · E exit</div>
      </div>
      <div class="p4-saved">Saved</div>`);
    Object.assign(this.el, {
      veh: root.querySelector('.p4-veh'), spd: root.querySelector('.p4-veh .spd'),
      fuelI: root.querySelector('.p4-veh .fuel i'), fuelB: root.querySelector('.p4-veh .fuel b'), fuelRow: root.querySelector('.p4-veh .fuel'),
      condI: root.querySelector('.p4-veh .cond i'), condB: root.querySelector('.p4-veh .cond b'), condRow: root.querySelector('.p4-veh .cond'),
      bed: root.querySelector('.p4-veh .bed'), hl: root.querySelector('.p4-veh .hl'), saved: root.querySelector('.p4-saved'),
    });
    this.redEl = document.createElement('div'); this.redEl.className = 'p4-red'; document.body.appendChild(this.redEl);
    this.promptKind = null;     // 'crate' | 'interact' | null – drives the mobile context buttons
    this.touch = false;
    this.vehicle = null;
    // Phase 5: weapon readout, siege timer, weather tag
    this.weapon = null; this.siege = null; this.weatherLabel = '';
    root.insertAdjacentHTML('beforeend', '<div class="p5-siege"></div>');
    const s5 = document.createElement('style'); s5.textContent = `
      .p5-siege { position: absolute; left: 50%; top: 66px; transform: translateX(-50%); padding: 6px 14px; font-size: 12px; letter-spacing: .18em; text-transform: uppercase;
        background: rgba(90,10,6,.65); border: 1px solid rgba(224,112,63,.6); color: #ffd9c4; font-weight: 700; display: none; }
      .p6-btns { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
      .p5-siege.show { display: block; } .p5-siege.warning { animation: p2pulse 1s ease-in-out infinite; }
      body.touch .p5-siege { top: 108px; }
      .p6-sub { position: absolute; left: 50%; bottom: 128px; transform: translateX(-50%); max-width: min(620px, 80vw); text-align: center; font-size: 15px; line-height: 1.4;
        color: #e9e1d2; text-shadow: 0 1px 3px #000, 0 0 8px #000; opacity: 0; transition: opacity .35s; pointer-events: none; }
      .p6-sub.show { opacity: 1; }
      .p6-sub b { display: block; font-size: 10px; letter-spacing: .35em; text-transform: uppercase; color: #8fd0ff; margin-bottom: 3px; }
      .p6-sub b::before { content: '◉ '; animation: p2pulse 1s ease-in-out infinite; }
      /* touch: centre the subtitle / prompt in the free space between the left HUD column and the button cluster */
      body.touch .p6-sub { bottom: auto; top: 138px; font-size: 12px; left: calc(48vw - 15px); max-width: calc(96vw - 414px); width: max-content; }
      body.touch .p2-prompt { left: calc(48vw - 105px); max-width: calc(96vw - 234px); width: max-content; }
      .p5-ads #crosshair { opacity: 0; } #crosshair { transition: opacity .12s; }`;
    document.head.appendChild(s5);
    this.el.siege = root.querySelector('.p5-siege');

    // extend the Phase 1 controls list
    const keys = document.querySelector('#overlay .keys');
    if (keys) keys.insertAdjacentHTML('beforeend', `
      <span><kbd>LMB</kbd></span><span>Swing crowbar (uses stamina)</span>
      <span><kbd>E</kbd> hold</span><span>Search crate quietly (4 s)</span>
      <span><kbd>Shift</kbd>+<kbd>E</kbd></span><span>Fast search (1.5 s, may crash loudly)</span>
      <span><kbd>H</kbd></span><span>Use meds (+35 health) · in a police cruiser: siren</span>
      <span><kbd>F</kbd></span><span>Flashlight</span>
      <span><kbd>Tab</kbd></span><span>Community &amp; Base (switch survivors, upgrades)</span>
      <span><kbd>E</kbd> at locker</span><span>Deposit rucksack</span>
      <span><kbd>T</kbd></span><span>Skip 1 hour (testing)</span>
      <span><kbd>E</kbd> at the truck</span><span>Drive (door) · trunk (tailgate)</span>
      <span>In the truck</span><span>WASD drive · Space brake · F headlights · C camera · H siren (police cruisers)</span>
      <span><kbd>1</kbd> <kbd>2</kbd></span><span>Crowbar / 9mm pistol</span>
      <span><kbd>M</kbd></span><span>Tactical map · click to set a waypoint</span>
      <span><kbd>N</kbd></span><span>Show / hide the minimap (tap it for the full map)</span>
      <span><kbd>3</kbd></span><span>Pump shotgun (once found)</span>
      <span><kbd>4</kbd> · <kbd>Q</kbd></span><span>Arsenal gun · cycle the guns you've found (hold LMB on automatics)</span>
      <span><kbd>G</kbd> · <kbd>B</kbd></span><span>Throw Molotov / Firecrackers · switch which</span>
      <span><kbd>E</kbd> on a survivor</span><span>Take them along as a follower / send them home</span>
      <span><kbd>RMB</kbd> · <kbd>R</kbd></span><span>Aim down sights · reload</span>
      <span><kbd>F9</kbd> or <kbd>\`</kbd></span><span>Dev / cheat menu</span>`);

    game.addEventListener('resources', (e) => {
      const { type, n } = e.detail;
      const b = root.querySelector(`b[data-r="${type}"]`);
      if (b) { b.textContent = game.resources[type]; if (n > 0) { b.classList.add('bump'); setTimeout(() => b.classList.remove('bump'), 600); } }
    });
    game.addEventListener('damaged', () => { this._blood = 1; });
    this._blood = 0;
  }

  setVisible(v) { this.root.classList.toggle('hidden', !v); if (!v) { this.progress(0); this.prompt(null); } }   // v2.6.2.1: an overlay / lost pointer lock never leaves a hold-progress ring or prompt stuck
  showDeath(v) { this.dead.classList.toggle('show', v); }

  prompt(main, sub = '', kind = undefined) {
    if (!main) { this.el.prompt.classList.remove('show'); this.promptKind = null; this.el.promptMain.innerHTML = ''; this.el.promptSub.innerHTML = ''; return; }   // v2.6.2.1: no stale prompt text left in the DOM
    this.promptKind = kind === undefined ? (/kbd>E</.test(main) ? 'interact' : null) : kind;
    if (this.touch) {   // phrase the prompt for the on-screen buttons
      const fastWord = kind === 'reinforce' ? 'Fix' : 'Fast';   // v1.6: the Fast button reads "Fix" at the safehouse door
      const tx = (h) => h.replace(/<kbd>Shift<\/kbd>\+<kbd>E<\/kbd>/g, `<kbd>${fastWord}</kbd>`).replace(/<kbd>E<\/kbd> hold/g, 'Hold <kbd>Search</kbd>')
        .replace(/<kbd>E<\/kbd>/g, '<kbd>Use</kbd>').replace(/also <kbd>Tab<\/kbd>/g, 'also the menu button').replace(/release E/g, 'let go');
      main = tx(main); sub = tx(sub);
    }
    if (this.el.promptMain.innerHTML !== main) this.el.promptMain.innerHTML = main;
    if (this.el.promptSub.innerHTML !== sub) this.el.promptSub.innerHTML = sub;
    this.el.prompt.classList.add('show');
  }

  progress(frac, fast = false) {
    const show = frac > 0;
    this.el.ring.classList.toggle('show', show);
    this.el.ring.classList.toggle('fast', fast);
    this.el.ringFg.setAttribute('stroke-dashoffset', String(119.4 * (1 - Math.min(1, frac))));
  }

  toast(text, danger = false) {
    const t = document.createElement('div'); t.className = 'p2-toast' + (danger ? ' danger' : ''); t.textContent = text;
    this.el.toasts.appendChild(t); setTimeout(() => t.remove(), 3300);
    while (this.el.toasts.children.length > 5) this.el.toasts.firstChild.remove();
  }

  // ---- Phase 4 ------------------------------------------------------------------------
  setTouch(on) { this.touch = on; document.body.classList.toggle('touch', on); }

  saved() {
    this.el.saved.classList.add('show'); clearTimeout(this._savedT);
    this._savedT = setTimeout(() => this.el.saved.classList.remove('show'), 1800);
  }

  /** Screamer shriek: blur + red pulse on the 3D view. strength 0..1 (by distance) */
  screamFx(strength = 1) {
    const cv = document.querySelector('canvas');
    if (cv) { cv.classList.add('p4-scream'); cv.style.filter = `blur(${(1 + 3 * strength).toFixed(1)}px) saturate(1.4) contrast(1.15)`; }
    this.redEl.classList.add('on');
    clearTimeout(this._screamT);
    this._screamT = setTimeout(() => { if (cv) { cv.classList.remove('p4-scream'); cv.style.filter = ''; } this.redEl.classList.remove('on'); }, 1200 + 900 * strength);
  }

  // ---- Phase 3 ------------------------------------------------------------------------
  setSurvivor(s) { this.el.name.textContent = s.name; this.el.trait.textContent = s.trait; }

  scare() { this.scareEl.classList.remove('go'); void this.scareEl.offsetWidth; this.scareEl.classList.add('go'); }

  /** Phase 6: radio / speech subtitle. */
  subtitle(speaker, text, seconds = 6) {
    // v2.6: radio lines queue instead of overwriting each other (faction news, promotions, events, lore notes …):
    // a line shows for at least 2.5 s; the next one waits. Identical lines are dropped; at most 4 wait.
    const now = performance.now();
    // v2.6.1: also queue behind a line that is being held under a banner (it has not been read yet)
    if (this.subEl?.classList.contains('show') && (now < (this._subMin ?? 0) || this._subHeld)) {
      this._subQ ??= [];
      if (!this._subQ.some((q) => q[1] === text) && this._subText !== text) { this._subQ.push([speaker, text, seconds]); if (this._subQ.length > 4) this._subQ.shift(); }
      return;
    }
    this._subMin = now + 2500; this._subText = text;
    if (!this.subEl) { this.subEl = document.createElement('div'); this.subEl.className = 'p6-sub'; this.root.appendChild(this.subEl); }
    this.subEl.innerHTML = `<b>${speaker}</b>${text}`;
    this.subEl.classList.add('show');
    this._subHeld = false; this._subEnd = now + seconds * 1000;
    HUD.prototype._subTimer.call(this, seconds * 1000);
  }
  /** v2.6.1: the line's clock. Paused by #holdSub while the layout has no room for it (a long banner on an iPhone SE). */
  _subTimer(ms) {
    clearTimeout(this._subT);
    this._subT = setTimeout(() => { this.subEl.classList.remove('show', 'wait'); this._subMin = 0; this._subText = null; this._subHeld = false; const n = this._subQ?.shift(); if (n) HUD.prototype.subtitle.call(this, ...n); }, ms);
  }
  /** v2.6.1: held = hidden under the banner. Its remaining time is frozen and it gets at least 2.5 s once it shows. */
  _holdSub(held) {
    if (held === !!this._subHeld) return;
    const now = performance.now(); this._subHeld = held;
    if (held) { clearTimeout(this._subT); this._subLeft = Math.max(2500, (this._subEnd ?? now) - now); }
    else { const ms = Math.max(2500, this._subLeft ?? 2500); this._subEnd = now + ms; this._subMin = now + 2500; HUD.prototype._subTimer.call(this, ms); }
  }

  banner(title, lines = []) {
    // v2.6: banners queue (THE BASE WAS OVERRUN + a siege + a camp cleared no longer stack on top of the crosshair):
    // while one is up, the next waits (same title → dropped, at most 3 wait) and follows once it has faded.
    const now = performance.now();
    if (now < (this._bannerUntil ?? 0)) {
      this._bannerQ ??= [];
      if (this._bannerTitle !== title && !this._bannerQ.some((q) => q[0] === title)) { this._bannerQ.push([title, lines]); if (this._bannerQ.length > 3) this._bannerQ.shift(); }
      return;
    }
    this._bannerTitle = title;
    this.bannerEl.innerHTML = `<h3>${title}</h3>${lines.map((l) => `<p>${l}</p>`).join('')}`;
    this._bannerUntil = now + (this._bannerQ?.length ? 4200 : 5500);   // v1.7: the siege pill steps down below it meanwhile
    this.bannerEl.classList.remove('go'); void this.bannerEl.offsetWidth; this.bannerEl.classList.add('go');
  }

  get menuOpen() { return this.menuEl.classList.contains('show'); }

  /**
   * Community & Base overlay.
   * @param {object} m  { survivors, activeIndex, canSwitch(i), maxHealth(s), maxStamina(s), staminaBase(s), traits,
   *                      resources, levels, facilities, forecast, atBase, rucksack, durability, day }
   * @param {object} h  { onSwitch(i), onUpgrade(id), onClose() }
   */
  showBaseMenu(m, h) {
    const bar = (v, cap, base, col) => `<div class="p3-mini"><i style="width:${(v / base) * 100}%;background:${col}"></i><i class="cap" style="width:${Math.max(0, (1 - cap / base) * 100)}%"></i></div>`;
    const cards = m.survivors.map((s, i) => {
      const cls = s.status === 'kia' ? 'kia' : (i === m.activeIndex ? 'active' : '');
      const sw = m.canSwitch(i);
      const btn = s.status === 'kia' ? `<span class="tr" style="color:#c8432f">${s.left ? 'Left' : 'KIA'} · day ${s.diedDay}</span>`   /* v2.9: left at low morale */
        : i === m.activeIndex ? '<span class="tr">Playing</span>'
        : s.status === 'follower' ? `<button class="p3-btn" data-dismiss="${i}">Send home</button>`   // Phase 6
        : `<span class="p6-btns">${s.status === 'base' && m.canLeave ? (m.leaving === i ? `<button class="p3-btn warn" data-leave="${i}" title="They take up to 2 Food and 1 Meds">Confirm: ${shortName(s.name)} leaves</button>` : `<button class="p3-btn" data-leave="${i}">Ask to leave</button>`) : ''}<button class="p3-btn" data-switch="${i}" ${sw.ok ? '' : 'disabled'} title="${sw.why ?? ''}">Play as</button>${m.canEnlist ? (() => { const en = m.canEnlist(s); return `<button class="p3-btn" data-enlist="${i}" ${en.ok ? '' : 'disabled'} title="${en.why ?? ''}">Take along</button>`; })() : ''}</span>`;
      const mh = m.maxHealth(s), ms = m.maxStamina(s), sb = m.staminaBase(s);
      return `<div class="p3-card ${cls}">
        <div class="top"><div><div class="nm">${s.name}</div><div class="tr">${s.trait} · ${s.status === 'base' ? (s.job === 'run' ? 'out on a scavenging run' : s.job === 'outpost' ? 'on outpost duty' : `${(m.community?.jobs?.[s.job ?? 'guard']?.name ?? 'Guard').toLowerCase()} at base`) : s.status === 'follower' ? 'following you' : s.status === 'active' ? 'in the field' : s.left ? 'left the community' : 'killed in action'}${s.recruited ? ' · recruit' : ''}</div></div>${btn}</div>
        <div class="bio">${s.bio}</div><div class="td">${m.traits[s.trait].desc}</div>
        ${this.#skillsHtml(s, m.community)}
        ${this.#jobHtml(s, i, m.community)}
        ${this.#riskHtml(s, i, m.risk)}
        ${s.status === 'kia' ? '' : `<div class="stats">
          <span>Health</span>${bar(Math.min(s.health, mh), mh, 100, '#c8432f')}<b>${Math.min(Math.round(mh), Math.round(s.health))}/${Math.round(mh)}</b>
          <span>Stamina</span>${bar(Math.min(s.stamina, ms), ms, sb, '#e3c98c')}<b>${Math.round(ms)}/${sb}</b>
          <span>Trauma</span>${bar(s.trauma, 60, 60, '#7d1f17')}<b>${Math.round(s.trauma)}</b>
          <span>Fatigue</span>${bar(s.fatigue, 60, 60, '#6a6f85')}<b>${Math.round(s.fatigue)}</b>
        </div>`}
        <div class="td">Kills: ${s.kills}</div></div>`;
    }).join('');
    // v2.9.4 (Phase B5): build time, Rush, slots – the three originals first, then the slot facilities
    const B = m.build, hrs = (h) => (h >= 1 ? `${Math.ceil(h * 10) / 10} h` : `${Math.max(1, Math.round(h * 60))} min`);
    const buildCard = B ? `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">Building: ${B.name} → level ${B.to}</div><div class="tr">About ${hrs(B.left)} left · Builders speed it up</div></div>
      <button class="p3-btn" data-rush ${m.resources.materials >= B.rush ? '' : 'disabled'}>Rush · ${B.rush} mats</button></div>
      <div class="p3-mini" style="margin-top:6px"><i style="width:${Math.min(100, Math.round(100 * B.done / B.need))}%;background:#e3c98c"></i></div></div>` : '';
    const facs = buildCard + Object.entries(m.facilities).map(([id, f]) => {
      const lvl = m.levels[id] ?? 0, cost = f.costs[lvl], c = m.canUpgrade ? m.canUpgrade(id) : { ok: lvl < 3 && m.resources.materials >= cost };
      const here = B?.id === id, label = lvl >= 3 ? 'Maxed' : here ? 'Building…' : `${lvl ? 'Upgrade' : 'Build'} · ${cost} mats${m.buildHours ? ` · ${m.buildHours[lvl]} h` : ''}`;
      if (f.slot && lvl === 0 && !here && m.slots && m.slots.used >= m.slots.total) return `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">${f.name}</div><div class="tr">Needs a free slot</div></div></div><div class="td">${f.effects[1]}</div></div>`;
      return `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">${f.name}${f.slot ? ' <small>(slot)</small>' : ''}</div><div class="tr">Level ${lvl}</div></div>
        <button class="p3-btn" data-up="${id}" ${c.ok ? '' : 'disabled'} title="${c.why ?? ''}">${label}</button></div>
        <div class="pips">${[1, 2, 3].map((k) => `<i class="${k <= lvl ? 'on' : ''}"></i>`).join('')}</div>
        <div class="td">${f.effects[lvl]}</div>${lvl < 3 ? `<div class="td">Next: ${f.effects[lvl + 1]}</div>` : ''}${!c.ok && c.why && lvl < 3 && !here ? `<div class="td"><span class="warn">${c.why}</span></div>` : ''}</div>`;
    }).join('') + (m.slots ? `<div class="p3-note">Facility slots: ${m.slots.used}/${m.slots.total} used at this home · one build at a time · every level costs 1 Material a day in upkeep.</div>` : '');
    // v2.9.4: Workshop scrap pile
    const SC = m.scrap, scrapHtml = !SC ? '' : `<h4>Workshop · scrap</h4>
      ${SC.queue.length ? `<div class="p3-note">On the pile: ${SC.queue.map((q, k) => `${q.name}${k === 0 ? ` (${hrs(q.left)} left)` : ''}`).join(' · ')}</div>` : ''}
      ${Object.entries(SC.recipes).map(([id, r]) => { const ok = SC.can(id); return `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">Break down ${r.name}</div><div class="tr">+${r.get} Materials · ${hrs(r.hours)} (a Mechanic speeds it up)</div></div>
        <button class="p3-btn" data-scrap="${id}" ${ok.ok ? '' : 'disabled'} title="${ok.why ?? ''}">Scrap</button></div>${ok.ok ? '' : `<div class="td"><span class="warn">${ok.why}</span></div>`}</div>`; }).join('')}`;
    // v1.6: fortifications (FortificationSystem.menuModel)
    const F = m.fort, fbtn = (act, label, ok, why = '') => `<button class="p3-btn" data-fort="${act}" ${ok ? '' : 'disabled'} title="${why}">${label}</button>`;
    const fortHtml = !F ? '' : (() => {
      const away = F.atBase ? '' : 'Only at the safehouse Workshop', mats = F.materials;
      const card = (nm, tr, btns, td) => `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">${nm}</div><div class="tr">${tr}</div></div><span class="p6-btns">${btns}</span></div>${td ? `<div class="td">${td}</div>` : ''}</div>`;
      return `<h4>Fortifications</h4>
        ${card('Front door', `${F.door.name} · tier ${F.door.tier}/3`, F.door.next ? fbtn('door', `${F.door.next} · ${F.door.cost} mats`, F.atBase && mats >= F.door.cost, away) : '<span class="tr">Maxed</span>',
          `${F.door.desc} · also <kbd>Shift</kbd>+<kbd>E</kbd> at the door`)}
        ${card('Windows (8)', `${F.windows.name}${F.windows.damaged ? ` · <span class="warn">${F.windows.damaged} damaged</span>` : ''}`,
          (F.windows.next ? fbtn('windows', `${F.windows.next} · ${F.windows.cost} mats`, F.atBase && mats >= F.windows.cost, away) : '') + (F.windows.damaged ? fbtn('repairWindows', `Repair · ${F.windows.repairCost} mats`, F.atBase && mats >= F.windows.repairCost, away) : '') || '<span class="tr">Maxed</span>',
          'During a siege part of the horde claws at the weakest windows and climbs in when they break · <kbd>E</kbd> at a window works too')}
        ${card('Spike barricades', `${F.spikes.built}/${F.spikes.total} up · ${F.spikes.metal} metal`,
          (F.spikes.canBuild ? fbtn('spikes', `Build · ${F.spikes.buildCost} mats`, F.atBase && mats >= F.spikes.buildCost, away) : '') + (F.spikes.canMetal ? fbtn('spikesMetal', `Metal · ${F.spikes.metalCost} mats`, F.atBase && mats >= F.spikes.metalCost, away) : '') || '<span class="tr">All metal</span>',
          'Zombies wading through are slowed and bleed · the stakes wear down · a Juggernaut smashes straight through')}
        ${card('Watchtower', F.tower.built ? `On watch: ${F.tower.guard ?? '<span class="warn">nobody</span>'}` : 'Not built',
          F.tower.built ? fbtn('guard', F.tower.guard ? 'Change guard' : 'Post a guard', F.tower.candidates > 0, F.tower.candidates ? '' : 'Nobody is resting at the safehouse') : fbtn('tower', `Build · ${F.tower.cost} mats`, F.atBase && mats >= F.tower.cost, away),
          'A survivor posted up top shoots anything coming at the house out to 32 m — sieges included')}`;
    })();
    // v1.7: relocating home
    const HB = m.home, homeHtml = !HB ? '' : `<h4>Home base · ${HB.name}</h4>${HB.options.map((o) => `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">${o.name}</div><div class="tr">${o.current ? 'Home' : `${o.materials} mats · ${o.survivors}+ survivors`}</div></div>
      ${o.current ? '' : `<button class="p3-btn" data-home="${o.id}" ${o.ok ? '' : 'disabled'} title="${o.why ?? ''}">Move here</button>`}</div>
      <div class="td">${o.desc}${!o.current && !o.ok ? ` · <span class="warn">${o.why}</span>` : ''}</div></div>`).join('')}
      <div class="p3-note">The locker, sieges and respawns move with you. Stockpile and facility levels come along; fortifications stay on the safehouse.</div>`;
    // v1.8: personal quests + morale
    const Q = m.quest, questHtml = !Q ? '' : `<h4>Morale &amp; personal quests</h4>
      <div class="p3-stock"><div>Morale<b class="${Q.morale <= 30 ? 'warn' : ''}">${Q.morale}</b></div><div>Influence<b>${Q.influence}</b></div><div>Quests done<b>${Q.done}</b></div></div>
      ${Q.active ? `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">★ ${Q.active.giver}</div><div class="tr">${Q.active.title}${Q.active.kind === 'clear' ? ` · ${Q.active.have}/${Q.active.need}` : ''}</div></div>
        <button class="p3-btn" data-quest="abandon" title="Morale drops">Give up</button></div><div class="td">“${Q.active.text}” · Reward: +${Q.active.reward.morale} Morale, +${Q.active.reward.influence} Influence, +${Q.active.reward.materials} Materials</div></div>`
      : Q.givers.length ? `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">Talk to someone</div><div class="tr">One personal quest at a time</div></div><span class="p6-btns">${Q.givers.map((g) => `<button class="p3-btn" data-quest="talk:${g.i}">${g.name}</button>`).join('')}</span></div>
        <div class="td">Survivors resting at base sometimes need something done. Helping them lifts everyone's morale — high morale helps people recover overnight.</div></div>`
      : '<div class="p3-note">Nobody is resting at base right now. People may also radio in with requests.</div>'}`;
    const short = m.resources.food < m.forecast.food || m.resources.materials < m.forecast.materials;
    // v2.9.7: tabs – Roster · Base · Outposts · Morale · Log. The tab bar never scrolls away; each tab scrolls on its own.
    const C = m.community, Qm = m.quest, OP = m.outposts, nOP = OP ? OP.list.filter((o) => o.claimed).length : 0, raid = OP?.list.some((o) => o.claimed && o.raid);
    const logRows = (m.events ?? []).slice(0, 40).map((r) => `<div class="td"><b>Day ${r.day}</b> · ${r.text}</div>`).join('');   // radio lines + dawn reports, newest first
    const moraleHtml = Qm ? `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">Morale ${Qm.morale}${C?.band ? ` · ${C.band.name}` : ''}</div><div class="tr">${C?.band?.desc ?? ''}</div></div></div>
        <div class="p3-mini" style="margin-top:6px"><i style="width:${Math.max(0, Math.min(100, Qm.morale))}%;background:${Qm.morale < 40 ? '#c8432f' : '#e3c98c'}"></i></div>
        ${(Qm.log ?? []).filter((r) => r.n).slice(0, 6).map((r) => `<div class="td"><b class="${r.n < 0 ? 'warn' : ''}">${r.n > 0 ? '+' : ''}${r.n}</b> ${r.why}</div>`).join('') || '<div class="td">Nothing has moved it lately.</div>'}</div>` : '';
    const n = (t) => `<span class="n">${t}</span>`;   // counts hide on a narrow phone
    const tabs = [['roster', `Roster${C ? n(` · ${C.living}`) : ''}`], ['base', `Base${m.build ? ' ⚒' : ''}`], ['outposts', `Outposts${nOP ? n(` · ${nOP}`) : ''}${raid ? ' ⚠' : ''}`], ['morale', `Morale${Qm ? n(` · ${Qm.morale}`) : ''}`], ['log', 'Log']];
    this.menuTab ??= 'roster';
    const prevPane = this.menuEl.querySelector('.p9-pane.on'), keepTop = prevPane?.dataset.pane === this.menuTab ? prevPane.scrollTop : 0;
    this.menuEl.innerHTML = `<div class="p3-panel p9-tabbed">
      <h2>Community &amp; Base <small>Day ${m.day} · ${m.atBase ? 'at home' : 'away from home'}</small></h2>
      <div class="p9-tabs" role="tablist">${tabs.map(([id, label]) => `<button class="p9-tab ${id === this.menuTab ? 'on' : ''}" data-tab="${id}" role="tab">${label}</button>`).join('')}</div>
      <div class="p9-pane ${this.menuTab === 'roster' ? 'on' : ''}" data-pane="roster">${this.#communityHtml(m)}${cards}
        <div class="p3-note">Switching sends your current survivor home to rest; the new one heads out from the home porch.
        Take one survivor along as a follower: they fight beside you, ride in the truck and carry a second rucksack.
        ${m.rucksack ? '<br><span class="warn">You are carrying a rucksack — deposit it at the locker before switching.</span>' : ''}</div></div>
      <div class="p9-pane ${this.menuTab === 'base' ? 'on' : ''}" data-pane="base"><h4>Stockpile</h4>
        <div class="p3-stock"><div>Food<b>${m.resources.food}</b></div><div>Meds<b>${m.resources.meds}</b></div><div>Materials<b>${m.resources.materials}</b></div><div>Crowbar<b>${Math.round(m.durability)}%</b></div></div>
        <h4>Facilities</h4>${facs}
        ${fortHtml}
        ${questHtml}
        ${homeHtml}
        ${this.#yardHtml(m.yard)}
        ${this.#ammoHtml(m.ammo)}
        ${scrapHtml}
        ${m.risk ? `<h4>Infirmary · Plague Cure</h4><div class="p3-card p3-fac"><div class="top"><div><div class="nm">Brew a Plague Cure</div><div class="tr">1 Plague Heart sample + 2 Meds · you have ${m.risk.samples} sample${m.risk.samples === 1 ? '' : 's'}, ${m.risk.cures} cure${m.risk.cures === 1 ? '' : 's'}</div></div>
          <button class="p3-btn" data-brew ${m.risk.brew.ok ? '' : 'disabled'} title="${m.risk.brew.why ?? ''}">Brew</button></div><div class="td">Cures any infection, even someone already turning. Destroy a Plague Heart to get a sample.${m.risk.brew.ok ? '' : ` <span class="warn">${m.risk.brew.why}</span>`}</div></div>` : ''}
        ${m.crafts ? `<h4>Workshop · crafting</h4>${Object.entries(m.crafts).map(([id, c]) => { const ok = m.canCraft(id), cost = m.craftCost(id), have = m.inventory?.[id] ?? 0;
          return `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">${c.name}</div><div class="tr">Carrying ${have}</div></div>
          <button class="p3-btn" data-craft="${id}" ${ok.ok ? '' : 'disabled'} title="${ok.why ?? ''}">Craft · ${Object.entries(cost).map(([k, n]) => `${n} ${k === 'materials' ? 'mats' : k}`).join(' + ')}</button></div>
          <div class="td">${c.desc}${ok.ok ? '' : ` · <span class="warn">${ok.why}</span>`}</div></div>`; }).join('')}` : ''}
        ${m.siegeNoise !== undefined ? `<div class="p3-note ${m.siegeNoise > 70 ? 'warn' : ''}">Base noise: ${Math.round(m.siegeNoise)}/100 — upgrades, gunshots and engines near home draw sieges. Every second night or so, they come anyway.</div>` : ''}
        <div class="p3-note ${short ? 'warn' : ''}">Upkeep each dawn: −${m.forecast.food} Food (1 per survivor, less with cooks), −${m.forecast.materials} Materials (1 per facility level).
        ${short ? 'You will come up short — scavenge before morning.' : ''}</div></div>
      <div class="p9-pane ${this.menuTab === 'outposts' ? 'on' : ''}" data-pane="outposts">${this.#outpostsHtml(OP) || '<div class="p3-note">No outposts claimed yet. Clear one out and claim it, then station people there from this tab.</div>'}</div>
      <div class="p9-pane ${this.menuTab === 'morale' ? 'on' : ''}" data-pane="morale">${moraleHtml}${questHtml}</div>
      <div class="p9-pane ${this.menuTab === 'log' ? 'on' : ''}" data-pane="log"><h4>Recent events</h4>${logRows || '<div class="p3-note">Nothing yet.</div>'}</div>
      <div class="p3-foot"><span><kbd>Tab</kbd> or the button to return.</span><button class="p3-btn" data-close>Back to the street</button></div>
    </div>`;
    { const on = this.menuEl.querySelector('.p9-pane.on'); if (on && keepTop) on.scrollTop = keepTop; }
    this.menuEl.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation(); this.menuTab = b.dataset.tab;
      this.menuEl.querySelectorAll('[data-tab]').forEach((t) => t.classList.toggle('on', t === b));
      this.menuEl.querySelectorAll('.p9-pane').forEach((q) => { q.classList.toggle('on', q.dataset.pane === this.menuTab); if (q.dataset.pane === this.menuTab) q.scrollTop = 0; });
    }));
    this.menuEl.classList.add('show');
    this.menuEl.querySelectorAll('[data-switch]').forEach((b) => b.addEventListener('click', () => h.onSwitch(+b.dataset.switch)));
    this.menuEl.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => h.onUpgrade(b.dataset.up)));
    this.menuEl.querySelector('[data-rush]')?.addEventListener('click', () => h.onRush?.());   // v2.9.4
    this.menuEl.querySelectorAll('[data-treat]').forEach((b) => b.addEventListener('click', () => { const [i, w] = b.dataset.treat.split(':'); h.onTreat?.(+i, w); }));   // v2.9.5
    this.menuEl.querySelectorAll('[data-run]').forEach((b) => b.addEventListener('click', () => { const [i, a] = b.dataset.run.split(':'); h.onRun?.(+i, a); }));
    this.menuEl.querySelectorAll('select[data-runfocus]').forEach((el) => el.addEventListener('change', () => h.onRun?.(+el.dataset.runfocus, 'focus', el.value)));
    this.menuEl.querySelectorAll('[data-rungear]').forEach((el) => el.addEventListener('change', () => h.onRun?.(+el.dataset.rungear, 'gear')));
    this.menuEl.querySelector('[data-brew]')?.addEventListener('click', () => h.onBrew?.());
    this.menuEl.querySelectorAll('[data-scrap]').forEach((b) => b.addEventListener('click', () => h.onScrap?.(b.dataset.scrap)));
    this.menuEl.querySelectorAll('[data-craft]').forEach((b) => b.addEventListener('click', () => h.onCraft?.(b.dataset.craft)));
    this.menuEl.querySelectorAll('[data-quest]').forEach((b) => b.addEventListener('click', () => h.onQuest?.(b.dataset.quest)));   // v1.8
    this.menuEl.querySelectorAll('[data-home]').forEach((b) => b.addEventListener('click', () => h.onHome?.(b.dataset.home)));   // v1.7
    this.menuEl.querySelectorAll('[data-fort]').forEach((b) => b.addEventListener('click', () => h.onFort?.(b.dataset.fort)));   // v1.6
    this.menuEl.querySelectorAll('[data-yard]').forEach((b) => b.addEventListener('click', () => h.onYard?.(b.dataset.yard)));   // v2.5c
    this.menuEl.querySelectorAll('[data-ammo]').forEach((b) => b.addEventListener('click', () => h.onAmmo?.(b.dataset.ammo)));   // v2.5c
    this.menuEl.querySelectorAll('[data-enlist]').forEach((b) => b.addEventListener('click', () => h.onEnlist?.(+b.dataset.enlist)));
    this.menuEl.querySelectorAll('[data-dismiss]').forEach((b) => b.addEventListener('click', () => h.onDismiss?.()));
    this.menuEl.querySelectorAll('[data-cap]').forEach((b) => b.addEventListener('click', () => h.onCap?.(+b.dataset.cap)));   // v2.9
    this.menuEl.querySelectorAll('[data-leave]').forEach((b) => b.addEventListener('click', () => h.onLeave?.(+b.dataset.leave)));   // v2.9.1
    this.menuEl.querySelectorAll('select[data-job]').forEach((el) => el.addEventListener('change', () => h.onJob?.(+el.dataset.job, el.value)));   // v2.9.2
    this.menuEl.querySelectorAll('select[data-station]').forEach((el) => el.addEventListener('change', () => { if (el.value !== '') h.onStation?.(+el.dataset.station, +el.value); }));   // v2.9.3
    this.menuEl.querySelectorAll('[data-unstation]').forEach((b) => b.addEventListener('click', () => h.onUnstation?.(+b.dataset.unstation)));
    this.menuEl.querySelectorAll('[data-outposts]').forEach((b) => b.addEventListener('click', () => h.onRecallOutposts?.()));
    this.menuEl.querySelectorAll('[data-jobs]').forEach((b) => b.addEventListener('click', () => (b.dataset.jobs === 'auto' ? h.onAuto?.() : h.onRecall?.())));
    this.menuEl.querySelector('[data-close]').addEventListener('click', () => h.onClose());
  }

  // ---- v2.9 Phase B1: skills + quirk on each card; beds, cap and morale above the roster (one column – phone first) -----------
  #skillsHtml(s, C) {
    if (!C || !s.sk || s.status === 'kia') return '';
    const q = C.quirks[s.quirk];
    const row = (id) => { const k = s.sk[id] ?? 0, need = C.xpNeed[k], pct = k >= 7 ? 100 : Math.round(100 * (s.xp?.[id] ?? 0) / need);
      return `<span>${C.skills[id].name}</span><span class="p9-stars" title="${C.skills[id].desc}">${'★'.repeat(k)}<i>${'★'.repeat(7 - k)}</i></span><b>${k >= 7 ? 'max' : `${pct}%`}</b>`; };
    return `${q ? `<div class="td">Quirk: <b class="${q.good ? '' : 'warn'}">${q.name}</b> — ${q.desc}</div>` : ''}
      <div class="stats p9-skills">${['c', 'w', 'f', 's'].map(row).join('')}</div>`;
  }
  /** v2.9.2: one native picker per survivor at home (on a phone it opens the system wheel – one tap, no tiny targets) */
  /** v2.9.5 (B6): injury / infection / turning, the treatments, and the scavenging-run card with its exact odds */
  #riskHtml(s, i, K) {
    if (!K || s.status === 'kia') return '';
    const tags = [];
    if (s.injured) tags.push('<span class="warn">Injured (−20 % speed)</span>');
    if (Number.isFinite(s.turnAt)) tags.push(`<span class="warn">TURNING — ${Math.max(0, Math.ceil(s.turnAt - K.now))} h left</span>`);
    else if (s.inf > 0) tags.push(`<span class="${s.inf >= 50 ? 'warn' : ''}">Infection ${Math.round(s.inf)} %</span>`);
    if (s.job === 'run' && s.run) tags.push(`On a run for ${s.run.f} — back in about ${Math.max(0, Math.ceil(s.run.u - K.now))} h`);
    const btn = (what, label) => { const c = K.can(s, what); return c.ok ? `<button class="p3-btn" data-treat="${i}:${what}">${label}</button>` : ''; };
    const treat = [btn('injury', 'Treat injury · 2 Meds'), btn('infection', 'Treat infection · 3 Meds'), btn('cure', 'Use a Plague Cure')].join('');
    let run = '';
    const P = K.pendingRun;
    if (P && P.idx === i) {
      const o = K.odds(s, P.gear), foc = ['food', 'meds', 'materials', 'ammo'];
      run = `<div class="p3-card p9-run"><div class="nm">Scavenging run · about ${Math.round(o.hours)} in-game hours</div>
        <div class="td p9-job">Look for: <select data-runfocus="${i}">${foc.map((f) => `<option value="${f}" ${f === P.focus ? 'selected' : ''}>${f[0].toUpperCase()}${f.slice(1)}</option>`).join('')}</select></div>
        <div class="td"><label><input type="checkbox" data-rungear="${i}" ${P.gear ? 'checked' : ''} ${K.gearOk ? '' : 'disabled'}> Take gear (3 Ammo + 1 Meds)${K.gearOk ? '' : ' — not enough in the stockpile'}</label></div>
        <div class="td">Comes back: <b>${o.back} %</b> · unhurt: <b>${o.safe} %</b>${K.loot ? (() => { const [lo, hi] = K.loot(s, P.focus); const k = Object.keys(lo)[0]; return ` · brings <b>${lo[k]}–${hi[k]} ${k[0].toUpperCase()}${k.slice(1)}</b>`; })() : ''}</div>
        <div class="td">Risks: <b>injury ${o.injury} %</b> · <b>infection ${o.infection} %</b> · <b class="warn">death ${o.death} %</b></div>
        <div class="td">Lowered by Cardio and Wits (injury), Cardio (infection), Fighting and Cardio (death), and by taking gear.</div>
        <div class="p9-choices p9-row"><button class="p3-btn" data-run="${i}:go">Send ${shortName(s.name)}</button><button class="p3-btn" data-run="${i}:cancel">Cancel</button></div></div>`;
    } else if (K.canSend(s).ok) run = `<button class="p3-btn" data-run="${i}:open">Send on a run…</button>`;
    return tags.length || treat || run ? `<div class="td">${tags.join(' · ')}</div>${treat || run ? `<div class="p6-btns p9-riskbtns">${treat}${P?.idx === i ? '' : run}</div>${P?.idx === i ? run : ''}` : ''}` : '';
  }
  #jobHtml(s, i, C) {
    if (!C?.jobs || s.status !== 'base') return '';
    if (s.job === 'run') return '';   // v2.9.5: away – the run line says when they are back
    if (s.job === 'outpost') return '<div class="td p9-job">On outpost duty — recall them under Outposts</div>';   // v2.9.3
    const cur = s.job ?? 'guard', J = C.jobs[cur], why = C.jobWhy?.(cur);
    const opts = Object.entries(C.jobs).map(([id, j]) => { const w = C.jobWhy?.(id); return `<option value="${id}" ${id === cur ? 'selected' : ''} ${w && id !== cur ? 'disabled' : ''}>${j.name}${j.trait && j.trait === s.trait ? ' ★' : ''}${w ? ` (${w})` : ''}</option>`; }).join('');
    return `<div class="td p9-job">Job: <select data-job="${i}">${opts}</select></div><div class="td">${J?.desc ?? ''}${J?.trait === s.trait ? ' · <b>specialist: counts double</b>' : ''}${why ? ` · <span class="warn">${why} — no effect until built</span>` : ''}</div>`;
  }
  /** v2.9.3 (B4): claimed outposts – who is stationed there, slots, produce, defence; station / recall in one tap each */
  #outpostsHtml(O) {
    if (!O) return '';
    const claimed = O.list.filter((o) => o.claimed); if (!claimed.length) return '';
    const card = (o) => {
      const free = o.stationed.length < o.slots, opts = O.candidates.map((c) => `<option value="${c.idx}">${c.name} · ${c.trait}${c.shooting ? ` · ${'★'.repeat(c.shooting)} Shooting` : ''}</option>`).join('');
      return `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">${o.name}${o.raid ? ' · <span class="warn">UNDER ATTACK</span>' : ''}</div>
        <div class="tr">Stationed ${o.stationed.length}/${o.slots} · defence ${o.defense} · +${o.stationed.length} ${o.produce === 'food' ? 'Food' : 'Materials'} a dawn${o.beds ? ` · ${o.beds} bed${o.beds > 1 ? 's' : ''}` : ''}</div></div></div>
        ${o.stationed.map((x) => `<div class="td">${x.name} <button class="p3-btn" data-unstation="${x.idx}">Recall</button></div>`).join('')}
        ${o.away.length ? `<div class="td">${o.away.join(', ')} (with you right now)</div>` : ''}
        ${free && O.candidates.length ? `<div class="td p9-job">Station: <select data-station="${o.i}"><option value="">choose someone…</option>${opts}</select></div>` : free ? '<div class="td">Nobody resting at home to send</div>' : `<div class="td">Full${o.slots < 2 ? ' — utility tier 2 opens a second slot' : ''}</div>`}</div>`;
    };
    return `<h4>Outposts</h4>${claimed.map(card).join('')}
      ${O.any ? '<div class="p9-choices p9-row"><button class="p3-btn" data-outposts="recall">Recall all from outposts</button></div>' : ''}
      <div class="p3-note">Each defender widens the outpost's safe zone by 10 m and brings in +1 at dawn. Raids hit staffed outposts now and then — close by you can join the fight; otherwise their defence (people, Shooting, upgrades) decides it. A fallen outpost costs a life and the claim.</div>`;
  }
  #communityHtml(m) {
    const C = m.community; if (!C) return '';
    const over = Math.max(0, C.living - C.beds), Q = m.quest, b = C.band;
    const capTxt = C.cap ? `${C.cap} (your cap)` : `${C.limit}`;
    return `<div class="p3-card p3-fac p9-comm"><div class="top"><div><div class="nm">Community · ${C.living} living</div>
        <div class="tr">Beds ${C.beds}${over ? ` · <span class="warn">${over} without a bed (−${5 * over} morale each dawn)</span>` : ''} · room for ${capTxt}</div></div>
        <span class="p6-btns"><button class="p3-btn" data-cap="-1" title="Lower your cap">−</button><button class="p3-btn" data-cap="1" title="Raise your cap (up to beds + 1)">+</button></span></div>
      <div class="p9-choices p9-row"><button class="p3-btn" data-jobs="auto">Auto-assign jobs</button><button class="p3-btn" data-jobs="recall">Everyone on guard</button></div>
      ${Q ? `<div class="td">Morale <b class="${Q.morale < 40 ? 'warn' : ''}">${Q.morale} · ${b.name}</b> — details in the Morale tab</div>` : ''}
      <div class="td">Beds come from your home and its Sleeping Area. One extra person can squeeze in; nobody past that (or past your own cap) can join. Skills grow by doing: sprint (Cardio), search (Wits), melee (Fighting), shoot (Shooting).</div></div>`;
  }

  hideBaseMenu() { this.menuEl.classList.remove('show'); }

  /** v2.9.1 (Phase B2): the recruit card – someone you rescued asks to join. One column, three big buttons (phone first).
   *  m = { person, trait, quirk, k, skills, beds, living, limit, source, food } · pick(choice: 'recruit' | 'supplies' | 'away') */
  showRecruitCard(m, pick) {
    this.recruitEl ??= (() => { const el = document.createElement('div'); el.className = 'p3-menu p9-recruit'; el.style.zIndex = '40'; document.body.appendChild(el); return el; })();   // v2.9.7: z 40 – above the pause / settings overlay
    const P = m.person, room = m.living < m.limit, over = room && m.living + 1 > m.beds, first = shortName(P.name);
    const where = { radio: 'answered your radio', flare: 'sent up the flare', holdout: 'was holed up waiting' }[m.source] ?? 'is grateful';
    const star = (k) => `${'★'.repeat(k)}<i>${'★'.repeat(7 - k)}</i>`;
    this.recruitEl.innerHTML = `<div class="p3-panel" style="max-width:420px">
      <h2>${P.name} <small>${where}</small></h2>
      <div class="p3-card"><div class="bio">“${P.bio}”</div>
        <div class="td"><b>${P.trait}</b> — ${m.trait?.desc ?? ''}</div>
        ${m.quirk ? `<div class="td">Quirk: <b class="${m.quirk.good ? '' : 'warn'}">${m.quirk.name}</b> — ${m.quirk.desc}</div>` : ''}
        <div class="stats p9-skills">${['c', 'w', 'f', 's'].map((id, i) => `<span>${m.skills[id].name}</span><span class="p9-stars">${star(m.k[i])}</span><b></b>`).join('')}</div></div>
      <div class="p3-note ${room ? (over ? 'warn' : '') : 'warn'}">Beds ${m.beds} · ${m.living} living · ${room ? (over ? `${first} would sleep on the floor (−5 morale each dawn)` : 'a bed is free') : 'no room — build a bigger Sleeping Area, move home or raise your cap'}</div>
      <div class="p9-choices">
        <button class="p3-btn" data-pick="recruit" ${room ? '' : 'disabled'}>Recruit ${first}</button>
        <button class="p3-btn" data-pick="supplies" ${m.food > 0 ? '' : 'disabled'}>Give supplies (${Math.min(2, m.food)} Food · +5 morale)</button>
        <button class="p3-btn" data-pick="away">Turn ${first} away</button>
      </div></div>`;
    this.recruitEl.classList.add('show');
    if (!this.recruitEl._swallow) { this.recruitEl._swallow = true; for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup']) this.recruitEl.addEventListener(ev, (e) => e.stopPropagation()); }   // v2.9.8
    this.recruitEl.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); pick(b.dataset.pick); }));
  }
  hideRecruitCard() { if (this.recruitOpen) this._recruitShut = performance.now(); this.recruitEl?.classList.remove('show'); }
  get recruitOpen() { return !!this.recruitEl?.classList.contains('show'); }
  /** v2.9.8: the card is up, or closed under 0.8 s ago – the tap that closed it (and the lock / visibility events a phone
   *  fires right after) must not open the Pause screen */
  get recruitBusy() { return this.recruitOpen || performance.now() - (this._recruitShut ?? -1e9) < 800; }

  // ---- v2.5c Step 2: yard & plot upgrades, ammo crafting, the outpost panel ------------------------------------------------
  #tierCard(name, tierName, t, btn, now, next, warn) {
    return `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">${name}</div><div class="tr">${tierName} · tier ${t}/3</div></div>${btn}</div>
      <div class="pips">${[1, 2, 3].map((k) => `<i class="${k <= t ? 'on' : ''}"></i>`).join('')}</div>
      <div class="td">${now}</div>${next ? `<div class="td">Next: ${next}</div>` : ''}${warn ? `<div class="td"><span class="warn">${warn}</span></div>` : ''}</div>`;
  }
  #yardHtml(Y) {
    if (!Y) return '';
    const cards = Y.ids.map((id) => {
      const D = Y.defs[id], t = Y.tiers[id] ?? 0, c = Y.check(id);
      const btn = t >= 3 ? '<span class="tr">Maxed</span>' : `<button class="p3-btn" data-yard="${id}" ${c.ok ? '' : 'disabled'} title="${c.why ?? ''}">${D.tiers[t + 1]} · ${D.costs[t]} mats</button>`;
      const need = t < 3 ? ` · needs ${D.crew[t]} at home${D.workshop?.[t] ? `, Workshop ${D.workshop[t]}` : ''}` : '';
      return this.#tierCard(D.name, D.tiers[t], t, btn, D.desc[t], t < 3 ? D.desc[t + 1] + need : '', c.ok || c.maxed ? '' : c.why);
    }).join('');
    const d = Y.dawn ?? {};
    return `<h4>Yard &amp; plots</h4>${cards}
      <div class="p3-note">Walls, gate, barricades and garden plots are built at the Highway 12 safehouse${Y.atSafehouse ? '' : ' — <span class="warn">you are away from it</span>'}; the reloading bench goes wherever home is.
      At home now: ${Y.crew} (${(Y.crewNames ?? []).join(', ') || 'nobody'}). Each dawn: garden +${d.plots ?? 0} Food${d.outpostFood ? `, outposts +${d.outpostFood} Food` : ''}${d.outpostMaterials ? `, +${d.outpostMaterials} Materials` : ''}.</div>`;
  }
  #ammoHtml(A) {
    if (!A) return '';
    const b = A.bench;
    const head = b.tier > 0 ? `${b.where ?? 'Bench'} · bench tier ${b.tier}${b.tier >= 3 ? ' (+25 %)' : ''}` : 'No bench here — build a reloading bench at home or a workbench at an outpost';
    const cards = A.recipes.map((r) => {
      const cost = Object.entries(r.cost).map(([k, n]) => `${n} ${k === 'materials' ? 'mats' : k}`).join(' + ');
      return `<div class="p3-card p3-fac"><div class="top"><div><div class="nm">${r.name}</div><div class="tr">${r.rounds} rds → +${r.ammo} Ammo</div></div>
        <button class="p3-btn" data-ammo="${r.id}" ${r.check.ok ? '' : 'disabled'} title="${r.check.why ?? ''}">Craft · ${cost}</button></div>
        <div class="td">For: ${r.for} · ${r.perRound} Ammo a round · bench tier ${r.bench}+${r.check.ok ? '' : ` · <span class="warn">${r.check.why}</span>`}</div></div>`;
    }).join('');
    return `<h4>Ammo crafting <small>${head}</small></h4>
      <div class="p3-stock"><div>Ammo<b>${A.infinite ? '∞' : A.ammo}</b></div></div>${cards}
      <div class="p3-note">Every gun draws from the one Ammo stockpile at its own rate per round — a batch adds exactly what firing those rounds costs.</div>`;
  }
  /** v2.5c: E at a claimed outpost – its utility upgrade and, from tier 2, the workbench */
  showOutpostMenu(m, h) {
    const U = m.U, t = m.tier, c = m.check;
    const btn = t >= 3 ? '<span class="tr">Maxed</span>' : `<button class="p3-btn" data-util ${c.ok ? '' : 'disabled'} title="${c.why ?? ''}">${U.tiers[t + 1]} · ${U.costs[t]} mats</button>`;
    this.menuEl.innerHTML = `<div class="p3-panel">
      <h2>${m.name} <small>Outpost · ${U.tiers[t]}</small></h2>
      <div><h4>Utility</h4>${this.#tierCard(U.name, U.tiers[t], t, btn, U.desc[t], t < 3 ? `${U.desc[t + 1]} · needs ${U.crew[t]} at home` : '', c.ok || c.maxed ? '' : c.why)}
        <div class="p3-stock"><div>Materials<b>${m.materials}</b></div><div>At home<b>${m.crew}</b></div></div></div>
      <div>${t >= 2 ? this.#ammoHtml(m.ammo) : '<h4>Workbench</h4><div class="p3-note">Upgrade this outpost to the Workbench tier to craft ammo here.</div>'}</div>
      <div class="p3-foot"><span>Paid from the community stockpile. The workbench works while you stand at this outpost.</span><button class="p3-btn" data-close>Back</button></div>
    </div>`;
    this.menuEl.classList.add('show');
    this.menuEl.querySelector('[data-util]')?.addEventListener('click', () => h.onUtility?.());
    this.menuEl.querySelectorAll('[data-ammo]').forEach((b) => b.addEventListener('click', () => h.onAmmo?.(b.dataset.ammo)));
    this.menuEl.querySelector('[data-close]').addEventListener('click', () => h.onClose());
  }

  /** Permadeath screen. survivors = the ones still alive (pick one), or [] for game over. */
  showKIA(dead, { day, survivors = [], onPick, onRestart }) {
    const over = survivors.length === 0;
    this.kiaEl.innerHTML = `
      <div class="tag">${over ? 'The community has fallen' : 'Killed in action'}</div>
      <h1>${dead.name}</h1>
      <div class="sub">${dead.trait} · fell on day ${day} · ${dead.kills} kill${dead.kills === 1 ? '' : 's'}</div>
      ${over ? `<div class="sub" style="margin-top:14px">No one is left to carry on.</div><div class="pick"><button class="p3-btn" data-restart>Start a new community</button></div>`
        : `<div class="sub" style="margin-top:14px">Choose who carries on</div><div class="pick">${survivors.map((s) =>
          `<button class="p3-btn" data-pick="${s.idx}">${s.name} · ${s.trait}</button>`).join('')}</div>`}`;
    this.kiaEl.classList.add('show');
    this.kiaEl.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => onPick(+b.dataset.pick)));
    this.kiaEl.querySelector('[data-restart]')?.addEventListener('click', () => onRestart());
  }

  hideKIA() { this.kiaEl.classList.remove('show'); }

  // ---- Phase 8: screen-space damage & lens effects (cheap CSS – the only version on Low) -------------
  #initScreenFx() {
    const st = document.createElement('style');
    st.textContent = `
      .p8-fx { position: fixed; inset: 0; pointer-events: none; z-index: 0; }   /* under the HUD text */
      .p8-blood { position: fixed; width: min(46vw, 420px); height: min(46vw, 420px); margin: calc(min(46vw, 420px) / -2) 0 0 calc(min(46vw, 420px) / -2);
        pointer-events: none; z-index: 5; background-size: contain; background-repeat: no-repeat; mix-blend-mode: multiply; opacity: 0; animation: p8blood .95s ease-out forwards; }
      @keyframes p8blood { 0% { opacity: 0; transform: var(--r) scale(.7); } 8% { opacity: .95; transform: var(--r) scale(1.05); } 100% { opacity: 0; transform: var(--r) scale(1.12); } }
      .p8-tunnel { background: radial-gradient(ellipse at center, transparent 38%, rgba(70,0,0,.55) 78%, rgba(20,0,0,.92) 100%); opacity: 0; transition: opacity .4s; }
      .p8-tunnel.beat { animation: p8beat .9s ease-in-out infinite; }
      @keyframes p8beat { 0%, 100% { filter: brightness(1); } 18% { filter: brightness(1.5); } }
      .p8-wet { opacity: 0; transition: opacity 2s; background-size: cover; }`;
    document.head.appendChild(st);
    // blood splatter texture (drawn once)
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
    const blob = (cx, cy, r, a) => { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, `rgba(120,0,0,${a})`); g.addColorStop(0.7, `rgba(90,0,0,${a * 0.8})`); g.addColorStop(1, 'rgba(60,0,0,0)'); x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, 6.29); x.fill(); };
    for (let i = 0; i < 26; i++) { const a = Math.random() * 6.28, d = Math.random() ** 1.6 * 100; blob(128 + Math.cos(a) * d, 128 + Math.sin(a) * d * 0.7, 8 + Math.random() * (40 - d * 0.25), 0.6 + Math.random() * 0.4); }
    for (let i = 0; i < 14; i++) { const a = Math.random() * 6.28, d = 60 + Math.random() * 60; blob(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, 2 + Math.random() * 5, 0.9); }
    this.bloodUrl = `url(${c.toDataURL()})`;
    // wet lens texture for Low (droplets near the edges, highlight + shadow rim)
    const w = document.createElement('canvas'); w.width = 512; w.height = 288; const y = w.getContext('2d');
    y.fillStyle = 'rgba(0,0,0,0)'; y.fillRect(0, 0, 512, 288);
    const edge = y.createRadialGradient(256, 144, 90, 256, 144, 300); edge.addColorStop(0, 'rgba(20,30,40,0)'); edge.addColorStop(1, 'rgba(20,30,40,.35)'); y.fillStyle = edge; y.fillRect(0, 0, 512, 288);
    for (let i = 0; i < 70; i++) {
      let px = Math.random() * 512, py = Math.random() * 288; if (Math.hypot((px - 256) / 256, (py - 144) / 144) < 0.55) continue;
      const r = 1 + Math.random() * 2;   // v2.6.2.1: smaller droplets – the 512×288 canvas is stretched ~4× to fullscreen (storm 'blobs')
      y.fillStyle = 'rgba(0,0,0,.12)'; y.beginPath(); y.ellipse(px + 1, py + 1.5, r, r * 1.15, 0, 0, 6.29); y.fill();
      y.fillStyle = 'rgba(220,235,255,.14)'; y.beginPath(); y.ellipse(px, py, r, r * 1.15, 0, 0, 6.29); y.fill();
      y.fillStyle = 'rgba(255,255,255,.38)'; y.beginPath(); y.arc(px - r * 0.35, py - r * 0.4, r * 0.22, 0, 6.29); y.fill();
    }
    this.fxTunnel = document.createElement('div'); this.fxTunnel.className = 'p8-fx p8-tunnel';
    this.fxWet = document.createElement('div'); this.fxWet.className = 'p8-fx p8-wet'; this.fxWet.style.backgroundImage = `url(${w.toDataURL()})`;
    this.root.prepend(this.fxTunnel, this.fxWet);
    this.postEnabled = false;   // set by main: the shader already does tunnel / wet lens on Medium & High
    this.rain = 0;
    this.game.addEventListener('damaged', (e) => this.#bloodHit(e.detail));
  }

  /** red splatter on the side of the screen the hit came from */
  #bloodHit({ amount = 10, from = null } = {}) {
    if (this.game.cheats?.god) return;
    let rel = Math.PI;                                    // unknown source: bottom
    if (from) {
      const p = this.controller.position, yaw = this.controller.yaw;
      const dx = from.x - p.x, dz = from.z - p.z;
      const fwd = -dx * Math.sin(yaw) - dz * Math.cos(yaw), right = dx * Math.cos(yaw) - dz * Math.sin(yaw);
      rel = Math.atan2(right, fwd);
    }
    const el = document.createElement('div'); el.className = 'p8-blood';
    el.style.left = `${50 + Math.sin(rel) * 36}%`; el.style.top = `${50 - Math.cos(rel) * 34}%`;
    el.style.setProperty('--r', `rotate(${rel}rad)`);
    el.style.backgroundImage = this.bloodUrl; el.style.animationDuration = `${0.7 + Math.min(0.8, amount / 30)}s`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1700);
    if (document.querySelectorAll('.p8-blood').length > 4) document.querySelector('.p8-blood')?.remove();
  }

  /**
   * v2.5 layout pass. Every HUD element that other systems add (follower panel, quest + contract pills, compass,
   * minimap, boss bar, siege pill, banners, radio subtitles, toasts, vehicle telemetry) is placed in one of three
   * columns so nothing overlaps on a phone in landscape (checked at 667×375, 844×390, 932×430) or on desktop:
   *   left   resources → vitals → follower → objective dock (pills; one-line "compact", or a single chip, when the
   *          column runs out of room before the joystick)
   *   centre clock or driving strip → compass → boss bar → siege → banner → subtitle → toasts, stopping above the
   *          interaction prompt; anything that would run past it is compacted (toasts first) instead of covering it
   *   right  menu buttons + minimap (MapSystem / MobileControls own those)
   */
  #layout() {
    const R = (el) => (el && el.offsetParent !== null && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' ? el.getBoundingClientRect() : null);
    const W = innerWidth, H = innerHeight, touch = this.touch, gap = touch ? 6 : 8;
    const $ = (sel) => document.querySelector(sel);
    // ---------- adopt the objective pills into the dock (once each)
    const dock = this.el.dock;
    for (const id of ['questpill', 'contractpill']) { const e = document.getElementById(id); if (e && e.parentElement !== dock) dock.insertBefore(e, this.el.chip); }
    // ---------- left column
    const res = R(this.root.querySelector('.p2-res')), vit = R(this.root.querySelector('.p2-vitals'));
    const fol = this.root.querySelector('.p6-fol'), folShown = fol?.classList.contains('show');
    let y;
    if (touch) {
      y = (vit?.bottom ?? 120) + gap;
      if (fol && folShown) { fol.style.top = `${Math.round(y)}px`; y += fol.getBoundingClientRect().height + gap; }
    } else y = (res?.bottom ?? 40) + 10;
    const hint = R(document.querySelector('#touchui .stick-hint')) ?? R(document.querySelector('#touchui .steerL'));
    const limit = touch ? Math.min(H * 0.66, (hint?.top ?? H * 0.62) - 6) : Math.min(H - 210, H * 0.62);
    dock.style.top = `${Math.round(y)}px`;
    const pills = [...dock.querySelectorAll('#questpill.show, #contractpill.show')];
    dock.classList.remove('compact', 'tiny');
    if (pills.length) {
      if (dock.getBoundingClientRect().bottom > limit) dock.classList.add('compact');
      if (dock.getBoundingClientRect().bottom > limit) { dock.classList.remove('compact'); dock.classList.add('tiny'); this.el.chip.textContent = `◆ ${pills.length} objective${pills.length > 1 ? 's' : ''} · board / map for details`; }
    }
    const leftR = Math.max(res?.right ?? 0, vit?.right ?? 0, folShown ? fol.getBoundingClientRect().right : 0, pills.length ? dock.getBoundingClientRect().right : 0);
    // the left column's edge at a given height (the resource row is wide but short; the stack under it is narrow)
    const lefts = [res, vit, folShown ? fol.getBoundingClientRect() : null, pills.length ? dock.getBoundingClientRect() : null].filter(Boolean);
    const leftAt = (top, bottom) => Math.max(14, ...lefts.filter((r) => r.top < bottom && r.bottom > top).map((r) => r.right + 10));
    // ---------- right boundary of the centre column
    const mini = R($('.p6-mini')), dev = R($('#devbtn'));
    // v2.5c: SAVED goes under the minimap (or under the top-right buttons when the minimap is off) – never on a button
    if (touch && this.el.saved) {
      const btm = Math.max(mini?.bottom ?? 0, ...['.pause', '.map', '.menu'].map((k) => R($(`#touchui ${k}`))?.bottom ?? 0), dev?.bottom ?? 0);
      const right = mini ? W - mini.right : 14;
      this.el.saved.style.top = `${Math.round((btm || 60) + gap)}px`; this.el.saved.style.right = `${Math.round(Math.max(8, right))}px`;
    }
    const tops = touch ? ['.pause', '.map', '.menu'].map((k) => R($(`#touchui ${k}`))).filter(Boolean) : [];
    const topBandR = Math.min(W - 14, ...tops.map((r) => r.left), ...(dev && dev.top < 70 ? [dev.left] : []), ...(mini && mini.top < 70 ? [mini.left] : [])) - 8;
    const lowR = Math.min(W - 14, mini ? mini.left : W, dev && dev.top >= 70 ? dev.left : W) - 8;
    const leftEdge = Math.max(14, leftR + 10);   // (kept for callers that want the whole column)
    // the interaction prompt is the floor (touch: it sits at 50% + 40 px; desktop: 50% + 58 px)
    const floor = H / 2 + (touch ? 30 : 46);
    const crossFloor = H / 2 - (touch ? 16 : 22);   // v2.6: the centre stack (banner, radio, toasts) ends above the crosshair
    const place = (el, top, minW = 0, wantW = null) => {
      const hgt = Math.max(20, el.getBoundingClientRect().height || 20);
      el.style.top = `${Math.round(top)}px`;
      const rTop = top < 64 ? topBandR : lowR, left = leftAt(top, top + hgt), right = Math.max(left + minW, rTop), w = right - left;
      el.style.left = `${Math.round(left + w / 2)}px`; el.style.top = `${Math.round(top)}px`; el.style.bottom = 'auto';
      el.style.maxWidth = `${Math.round(w)}px`;
      if (wantW !== null) el.style.width = `${Math.round(Math.min(wantW, w))}px`;
      return el.getBoundingClientRect();
    };
    let cy = touch ? 6 : 12;
    // 1 clock / driving strip
    const veh = this.el.veh, driving = veh.classList.contains('show');
    const clock = this.root.querySelector('.p3-clock');
    // a top-band item that does not fit between the resource row and the menu buttons (iPhone SE) drops below them
    const placeTop = (el) => {
      el.classList.remove('tight'); el.style.maxWidth = 'none';
      const over = (r) => r.right > topBandR + 1 || r.left < leftAt(r.top, r.bottom) - 1 || el.scrollWidth > el.clientWidth + 1;
      let r = place(el, cy);
      if (over(r)) { el.classList.add('tight'); el.style.maxWidth = 'none'; r = place(el, cy); }
      if (over(r)) { cy = Math.max(cy, 64); el.style.maxWidth = 'none'; r = place(el, cy); }
      return r;
    };
    if (touch && driving) { const r = placeTop(veh); cy = r.bottom + 4; }
    else if (R(clock)) { if (touch) { const r = placeTop(clock); cy = r.bottom + 4; } else cy = clock.getBoundingClientRect().bottom + 4; }
    // 2 compass
    const comp = this.root.querySelector('.p6-compass');
    if (R(comp)) { const r = place(comp, cy, 0, touch ? 210 : 340); cy = r.bottom + 4; }
    // 3 boss bar, 4 siege pill
    const boss = $('#bossbar');
    if (boss && boss.classList.contains('show')) { const r = place(boss, cy, 0, touch ? 320 : 420); cy = r.bottom + gap; }
    const siege = this.el.siege;
    if (siege.classList.contains('show')) { const r = place(siege, cy); cy = r.bottom + gap; }
    // 5 banner (while it is up), 6 subtitle, 7 toasts – stop at the prompt
    const bannerUp = performance.now() < (this._bannerUntil ?? 0), subUp = !!this.subEl?.classList.contains('show');
    const sub = this.subEl, ban = this.bannerEl, y0 = cy;
    // banner + subtitle must end above the prompt: give up detail step by step until they do
    const steps = [() => {}, () => ban.classList.add('compact'), () => sub?.classList.add('l2'), () => ban.classList.add('short'), () => sub?.classList.add('l1'), () => ban.classList.add('tiny'), () => { if (bannerUp || this._bannerQ?.length) sub?.classList.add('wait'); }];   // v2.6.1: a line waits only for a banner
    sub?.classList.remove('l1', 'l2', 'wait'); ban.classList.remove('short', 'compact', 'tiny');
    if (touch && (this._bannerQ?.length || subUp)) ban.classList.add('compact');   // something else wants the room
    let subR = null, cyNoSub = y0;
    for (const step of steps) {
      step(); cy = y0; subR = null;
      if (bannerUp) { const r = place(ban, Math.max(cy, touch ? cy : H * 0.22)); cy = r.bottom + gap; }
      cyNoSub = cy;
      if (subUp && !sub.classList.contains('wait')) {   // v2.6: 'wait' = no room under the banner; the line stays queued on screen-time
        if (touch || cy > H - 160) { const r = place(sub, cy); subR = r; cy = r.bottom + gap; }
        else { sub.style.top = ''; sub.style.bottom = ''; sub.style.left = ''; sub.style.maxWidth = ''; }
      }
      if (cy - gap <= crossFloor || (!bannerUp && !subUp)) break;
    }
    // v2.6.1: still no room above the crosshair with no banner to wait for (iPhone SE + a boss bar / siege pill): the radio
    // line drops to a low slot under the interaction prompt, between the left column and the touch buttons – it is read,
    // the crosshair stays clear, and the toasts keep the space above it.
    if (touch && subUp && subR && !sub.classList.contains('wait') && subR.bottom > crossFloor + 1) {
      const pr = this.el.prompt?.getBoundingClientRect?.();
      const top = Math.max(floor + 34, pr && pr.height ? pr.bottom + gap : 0);
      sub.classList.remove('l1'); sub.classList.add('l2'); place(sub, top);
      const sr = sub.getBoundingClientRect();
      const btnL = [...document.querySelectorAll('#touchui .btn:not(.hide)')].map((b) => b.getBoundingClientRect()).filter((b) => b.width && b.left > W * 0.4 && b.top < sr.bottom + 40 && b.bottom > top - 4).map((b) => b.left);
      const left = leftAt(top, top + sr.height), right = Math.min(lowR, ...btnL) - 8, w = Math.max(160, right - left);
      sub.style.left = `${Math.round(left + w / 2)}px`; sub.style.maxWidth = `${Math.round(w)}px`;
      sub.classList.add('low'); cy = cyNoSub;
    } else sub?.classList.remove('low');
    if (sub) this._holdSub(subUp && sub.classList.contains('wait'));   // v2.6.1: a held line is not lost, it waits
    const t = this.el.toasts;
    if (touch) {
      t.style.display = ''; t.classList.remove('one'); let r = place(t, cy);
      if (r.height && r.bottom > crossFloor) { t.classList.add('one'); r = t.getBoundingClientRect(); }      // only the newest
      if (r.height && r.bottom > crossFloor) t.style.display = 'none';                                       // v2.6: no room above the crosshair: wait
    } else {   // desktop: bottom-right, above the vehicle panel when driving
      const vr = R(veh); t.style.left = ''; t.style.top = ''; t.style.maxWidth = '';
      t.style.bottom = `${Math.round(vr ? H - vr.top + 12 : 90)}px`;
      // the bottom-centre radio subtitle stays clear of the toast column and the vitals block
      if (subUp && !sub.style.top) {
        const tl = t.getBoundingClientRect(), vl = vit?.right ?? 0;
        const half = Math.min(310, (tl.width ? tl.left : W - 22) - 16 - W / 2, W / 2 - vl - 16);
        sub.style.maxWidth = `${Math.max(240, Math.round(half * 2))}px`;
      }
    }
    // the interaction prompt: centred in the free band between the left column and the right-hand buttons
    if (touch) {
      const pr = this.el.prompt, prr = pr.getBoundingClientRect();
      const btns = [...document.querySelectorAll('#touchui .btn:not(.hide)')].map((b) => b.getBoundingClientRect()).filter((b) => b.width && b.bottom > prr.top - 4 && b.top < prr.bottom + 4 && b.left > W * 0.4);
      const pl = leftAt(prr.top, prr.bottom), prR = Math.min(W - 14, ...btns.map((b) => b.left)) - 8;
      pr.style.left = `${Math.round((pl + prR) / 2)}px`; pr.style.maxWidth = `${Math.round(Math.max(160, prR - pl))}px`; pr.style.transform = 'translateX(-50%)';
    }
    this._layout = { leftR, topBandR, lowR, floor, limit };
  }

  update(dt) {
    const g = this.game, c = this.controller;
    if (this._bannerQ?.length && performance.now() >= (this._bannerUntil ?? 0) + 350) { const [t, l] = this._bannerQ.shift(); this.banner(t, l); }   // v2.6 queue
    if (!this.fxTunnel) this.#initScreenFx();
    // Phase 8: low-health tunnel (pulses with the heartbeat) + wet lens on Low
    const frac = g.health / Math.max(1, g.maxHealth || 100), low = g.dead ? 1 : Math.max(0, Math.min(1, (0.35 - frac) / 0.3));
    const op = (low * (this.postEnabled ? 0.55 : 1)).toFixed(2);
    if (this.fxTunnel.style.opacity !== op) this.fxTunnel.style.opacity = op;
    this.fxTunnel.classList.toggle('beat', low > 0.05 && !g.dead);
    const wet = this.postEnabled ? '0' : Math.min(1, this.rain * 1.1).toFixed(2);
    if (this.fxWet.style.opacity !== wet) this.fxWet.style.opacity = wet;
    // dual caps (Phase 3): the bar is the survivor's full potential, the hatched end is lost to Trauma / Fatigue
    const hp = g.health / g.maxHealth;
    this.el.hpFill.style.transform = `scaleX(${g.health / 100})`; this.el.hpNum.textContent = Math.ceil(g.health);
    this.el.hpCap.style.width = `${Math.max(0, 100 - g.maxHealth)}%`;
    this.el.hp.classList.toggle('low', hp < 0.3);
    const base = c.staminaBase ?? c.maxStamina, st = c.staminaFraction;
    this.el.stFill.style.transform = `scaleX(${c.stamina / base})`; this.el.stNum.textContent = Math.round(c.stamina);
    this.el.stCap.style.width = `${Math.max(0, (1 - c.maxStamina / base) * 100)}%`;
    // status line
    const d = Math.round(g.weaponDurability ?? 100), w = this.weapon;
    if (w?.current === 'arm' && w.armDef) {   // v2.1 arsenal: name · rounds in the mag / rounds the Ammo stockpile buys
      const a = w.armDef, res = g.cheats?.infAmmo ? '∞' : w.armReserve, mag = w.armMags[a.id] ?? 0, lab = `${a.name.replace(/ \(.*\)/, '')} `;
      if (this.el.dur.firstChild.nodeValue !== lab) this.el.dur.firstChild.nodeValue = lab;
      this.el.durB.textContent = w.armReloadT > 0 && !w.armLoading ? 'reloading' : a.spinUp && w.trigger && w.spin < a.spinUp ? 'spinning up' : `${mag}/${res}`;
      this.el.dur.classList.toggle('bad', mag === 0);
    } else if (w?.current === 'shotgun') {   // Phase 7
      const res = g.cheats?.infAmmo ? '∞' : w.shellReserve;
      if (this.el.dur.firstChild.nodeValue !== '12ga ') this.el.dur.firstChild.nodeValue = '12ga ';
      this.el.durB.textContent = w.loadingShells ? `loading ${w.shells}/${w.shellSize}` : `${w.shells}/${res}`;
      this.el.dur.classList.toggle('bad', w.shells === 0);
    } else if (w?.current === 'pistol') {
      const res = g.cheats?.infAmmo ? '∞' : (g.resources.ammo ?? 0);
      if (this.el.dur.firstChild.nodeValue !== '9mm ') this.el.dur.firstChild.nodeValue = '9mm ';
      this.el.durB.textContent = w.reloadT > 0 ? 'reloading' : `${w.mag}/${res}`;
      this.el.dur.classList.toggle('bad', w.mag === 0);
    } else {
      if (this.el.dur.firstChild.nodeValue !== 'Crowbar ') this.el.dur.firstChild.nodeValue = 'Crowbar ';
      this.el.durB.textContent = d <= 0 ? 'bent' : `${d}%`; this.el.dur.classList.toggle('bad', d < 25);
    }
    if (w?.isGun && w.cond) {   // v3.0.5: a jam, or how worn the gun in hand is
      const gc = w.cond(), jam = w.jammed && w.jammed === w.gunId;
      if (jam) { this.el.durB.textContent = w.clearT > 0 ? 'clearing jam' : 'JAMMED · R'; this.el.dur.classList.add('bad'); }
      else if (gc < 80) this.el.durB.textContent += ` · ${gc >= 60 ? 'worn' : gc >= 30 ? 'poor' : 'failing'} ${Math.round(gc)}%`;
    }
    document.body.classList.toggle('p5-ads', (w?.aimBlend ?? 0) > 0.5);
    const ss = this.siege?.status;
    this.el.siege.classList.toggle('show', !!ss);
    if (ss) { if (this.el.siege.textContent !== ss.text) this.el.siege.textContent = ss.text; this.el.siege.classList.toggle('warning', ss.phase === 'warning'); }
    // v2.5: the siege pill is placed by #layout (under the boss bar, above the banner)
    this.el.torch.classList.toggle('on', this.info.flashlight); this.el.torchB.textContent = this.info.flashlight ? 'on' : 'off';
    // Phase 7: selected throwable (only when you carry any)
    const th = this.throwables, inv = g.inventory ?? {};
    const anyT = (inv.molotov ?? 0) + (inv.firecracker ?? 0) > 0;
    this.el.thr.style.display = th && anyT ? '' : 'none';
    if (th && anyT) {
      const lbl = th.selected === 'molotov' ? 'Molotov ' : 'Crackers ';
      if (this.el.thr.firstChild.nodeValue !== lbl) this.el.thr.firstChild.nodeValue = lbl;
      const n = `${th.count}`; if (this.el.thrB.textContent !== n) this.el.thrB.textContent = n;
    }
    const r = g.rucksack;
    this.el.ruck.classList.toggle('show', !!r);
    if (r) { const txt = `Rucksack · ${r.label} ×${r.amount} — heavy`; if (this.el.ruck.textContent !== txt) this.el.ruck.textContent = txt; }
    const v = this.vehicle, driving = !!v?.driving;
    this.el.veh.classList.toggle('show', driving);
    document.body.classList.toggle('driving', driving);
    if (driving) {
      this.el.spd.firstChild.nodeValue = String(Math.round(v.speedKmh));
      this.el.fuelI.style.transform = `scaleX(${v.fuel / 100})`; this.el.fuelB.textContent = `${Math.round(v.fuel)}%`;
      this.el.fuelRow.classList.toggle('low', v.fuel < 15);
      this.el.condI.style.transform = `scaleX(${v.health / 100})`; this.el.condB.textContent = `${Math.round(v.health)}%`;
      this.el.condRow.classList.toggle('low', v.health < 35);
      const ts = v.cfg?.trunkSize ?? 4;   // v1.5: cruiser trunk holds one
      this.el.bed.textContent = this.touch ? `${v.trunk.length}/${ts} bags` : `${v.trunk.length}/${ts} rucksack${ts > 1 ? 's' : ''}`; this.el.hl.textContent = (v.lights ? 'lights' : 'dark') + (v.siren ? ' · SIREN' : '');
    }
    if (this.el.clockT.textContent !== this.info.clock) {
      this.el.clockT.textContent = this.info.clock; this.el.clockD.textContent = this.info.day;
      this.el.clockP.textContent = this.info.phase + (this.weatherLabel && this.weatherLabel !== 'Clear' ? ` · ${this.weatherLabel}` : ''); this.el.clockP.className = 'ph' + (this.info.phase === 'Night' ? ' night' : '');
    }
    this.el.st.classList.toggle('exhausted', c.exhausted);

    // noise meter: 5 bars, only visible while there is noise
    const n = g.noise;
    this.el.noise.style.opacity = n > 0.04 ? Math.min(1, n * 2.2).toFixed(2) : '0';
    const lit = Math.ceil(n * 5);
    this.el.noiseBars.forEach((b, i) => b.classList.toggle('on', i < lit));
    this.el.noise.classList.toggle('loud', n > 0.7);
    this.el.noiseLabel.textContent = g.noiseSource === 'crash' ? 'crash!' : 'noise';

    this._layT -= dt;
    if (this._layT <= 0) { this._layT = 0.1; this.#layout(); }   // v2.5: ten times a second is plenty

    this._blood = Math.max(0, this._blood - dt * 1.4);
    const lowHp = hp < 0.3 ? 0.25 + 0.15 * Math.sin(performance.now() / 260) : 0;
    this.el.blood.style.opacity = Math.max(this._blood, lowHp).toFixed(3);
  }
}
