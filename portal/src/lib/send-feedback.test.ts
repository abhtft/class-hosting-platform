import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_BYTES, feedbackBody, feedbackPage, imageProblem, screenDetails, senderRole } from './send-feedback';

const words = { none: 'none', type: 'type', big: 'big', empty: 'empty' };

describe('Send feedback (the classic feedback.js rules)', () => {
  it('names the page the server accepts', () => {
    expect(feedbackPage('teacher')).toBe('teacher');
    expect(feedbackPage('student')).toBe('student');
  });
  it('sends with the right session', () => {
    expect(senderRole('student', (r) => r === 'student' || r === 'user')).toBe('student');
    expect(senderRole('student', (r) => r === 'user')).toBe('user');
    expect(senderRole('teacher', (r) => r === 'teacher' || r === 'student')).toBe('teacher');
    expect(senderRole('teacher', () => false)).toBeUndefined();
  });
  it('checks a screenshot before it is attached', () => {
    expect(imageProblem(null, words)).toBe('none');
    expect(imageProblem({ type: 'image/gif', size: 10 }, words)).toBe('type');
    expect(imageProblem({ type: 'image/png', size: MAX_IMAGE_BYTES + 1 }, words)).toBe('big');
    expect(imageProblem({ type: 'image/webp', size: 0 }, words)).toBe('empty');
    expect(imageProblem({ type: 'image/jpeg', size: 1000 }, words)).toBe('');
  });
  it('builds the body the server takes', () => {
    const context = screenDetails({ page: 'student', area: 'Publish', project: 'x'.repeat(100), width: 390.4, height: 844 });
    expect(context).toEqual({ screen: 'student#Publish', project: 'x'.repeat(80), viewport: '390x844' });
    expect(feedbackBody({ page: 'student', type: 'bug', area: 'Publish', summary: '  Wraps  ', details: ' ', context, image: 'k1' }))
      .toEqual({ page: 'student', type: 'bug', area: 'Publish', summary: 'Wraps', details: '', context, image: 'k1' });
    expect(feedbackBody({ page: 'teacher', type: 'idea', area: '', summary: 'a', details: 'b' })).toEqual({ page: 'teacher', type: 'idea', area: '', summary: 'a', details: 'b' });
  });
});
