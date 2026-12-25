// The page's own form, as an old site would have it: it sends to its own backend and knows nothing about leads.
document.getElementById('own').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target, answer = document.getElementById('answer');
  answer.textContent = 'Sending…';
  try {
    const response = await fetch('/api/enquiry', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    const data = await response.json();
    answer.textContent = data.message;
    if (response.ok) form.reset();
  } catch {
    answer.textContent = 'It could not be sent. Please try again.';
  }
});
