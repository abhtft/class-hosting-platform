// The platform logo (drawn by tools/make_logo.py into web/logo.svg). The app is served from <portal>/app/, so the
// logo sits one folder up, as the tab icon link in index.html already uses it. Not bundled, so one file serves every page.
export const LOGO = '../logo.svg';

// The interactive user guide (web/guide.html), one folder up like the logo. Opened in a new tab so the reader keeps their place here.
export const GUIDE = '../guide.html';

// The product's name, shown in the sidebar, the start page and sign-in pages (business rename, D3). One constant, so a new name is one line.
export const PRODUCT_NAME = 'Margdarshak Apps';
