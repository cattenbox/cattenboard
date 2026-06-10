import { describe, expect, test } from 'bun:test';

describe('CORS origin parsing', () => {
  test('parses comma-separated origins', () => {
    const raw = 'https://app.example.com,https://www.example.com';
    const origins = raw.split(',').map((s) => s.trim()).filter(Boolean);
    expect(origins).toEqual(['https://app.example.com', 'https://www.example.com']);
  });

  test('falls back to localhost when empty', () => {
    const raw = '';
    const origins = raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : ['http://localhost:5173', 'http://127.0.0.1:5173'];
    expect(origins).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173']);
  });
});
