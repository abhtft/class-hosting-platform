// The public "Report a site" page. It sends POST /api/site-report; nothing is stored in the browser.
const form = document.getElementById('report-form');
const status = document.getElementById('report-status');
const site = document.getElementById('report-site');

// the kit's footer link opens this page with ?site=<address of the site>
const wanted = new URLSearchParams(window.location.search).get('site');
if (wanted) site.value = wanted.slice(0, 120);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const send = document.getElementById('report-send');
  status.textContent = '';
  send.disabled = true;
  try {
    const response = await fetch('/api/site-report', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        site: site.value,
        reason: document.getElementById('report-reason').value,
        details: document.getElementById('report-details').value,
        contact: document.getElementById('report-contact').value,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok) {
      form.reset();
      status.textContent = data.message || 'Thank you. We will look at it.';
    } else {
      status.textContent = data.message || data.error || 'The report could not be sent. Please try again in a moment.';
    }
  } catch {
    status.textContent = 'The report could not be sent. Check your connection and try again.';
  } finally {
    send.disabled = false;
  }
});
