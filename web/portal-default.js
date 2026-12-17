// Which portal a plain address opens for a browser that has not picked one (web/portal-switch.js). The publish replaces this file with
// 'new' when it runs with PORTAL_NEW_DEFAULT=1 (admin.mjs portal-publish). Anyone can still pick with ?portal=new or ?portal=classic.
window.PORTAL_DEFAULT = 'classic';
