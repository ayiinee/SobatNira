// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TextField } from './Field';
import { required } from './validators';

afterEach(cleanup);

describe('TextField', () => {
  it('shows error only after blur', () => {
    render(<TextField label="Nama" value="" onChange={() => {}} rules={[required()]} />);
    const input = screen.getByLabelText('Nama');
    expect(screen.queryByText('Wajib diisi.')).toBeNull();
    fireEvent.blur(input);
    expect(screen.getByText('Wajib diisi.')).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });
  it('shows error immediately with showErrors', () => {
    render(<TextField label="Nama" value="" onChange={() => {}} rules={[required()]} showErrors />);
    expect(screen.getByText('Wajib diisi.')).toBeTruthy();
  });
});

describe('TextField email hint and onBlur', () => {
  it('only claims valid for a real email', () => {
    const { rerender } = render(<TextField label="Email" type="email" value="abc" onChange={() => {}} />);
    fireEvent.blur(screen.getByLabelText('Email'));
    expect(screen.queryByText('Format email benar.')).toBeNull();
    rerender(<TextField label="Email" type="email" value="a@b.co" onChange={() => {}} />);
    expect(screen.getByText('Format email benar.')).toBeTruthy();
  });
  it('keeps the caller onBlur', () => {
    let called = 0;
    render(<TextField label="Nama" value="" onChange={() => {}} onBlur={() => { called++; }} />);
    fireEvent.blur(screen.getByLabelText('Nama'));
    expect(called).toBe(1);
  });
});
