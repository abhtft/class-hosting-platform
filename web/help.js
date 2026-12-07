import { feedbackButton } from './common.js';

const slot = document.getElementById('feedback-slot');
if (slot) slot.replaceChildren(feedbackButton({ page: 'help' }));
