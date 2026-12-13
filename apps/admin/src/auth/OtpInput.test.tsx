// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OtpInput } from './OtpInput';

afterEach(cleanup);

describe('OtpInput', () => {
  it('fills from a pasted code with spaces and completes once', () => {
    const onChange = vi.fn();
    const onComplete = vi.fn();
    render(<OtpInput value="" onChange={onChange} onComplete={onComplete} />);
    fireEvent.paste(screen.getByLabelText('Digit 1 dari 6'), { clipboardData: { getData: () => '123 456' } });
    expect(onChange).toHaveBeenCalledWith('123456');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('123456');
  });

  it('keeps only the first 6 digits of a longer paste', () => {
    const onComplete = vi.fn();
    render(<OtpInput value="" onChange={() => {}} onComplete={onComplete} />);
    fireEvent.paste(screen.getByLabelText('Digit 1 dari 6'), { clipboardData: { getData: () => '1234567890' } });
    expect(onComplete).toHaveBeenCalledWith('123456');
  });

  it('moves focus to the next box after typing a digit', () => {
    render(<OtpInput value="" onChange={() => {}} onComplete={() => {}} />);
    fireEvent.change(screen.getByLabelText('Digit 1 dari 6'), { target: { value: '1' } });
    expect(document.activeElement).toBe(screen.getByLabelText('Digit 2 dari 6'));
  });

  it('treats a multi-digit change (autofill) like a paste', () => {
    const onComplete = vi.fn();
    render(<OtpInput value="" onChange={() => {}} onComplete={onComplete} />);
    fireEvent.change(screen.getByLabelText('Digit 1 dari 6'), { target: { value: '123 456' } });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('123456');
  });

  it('keeps all digits when typed faster than React re-renders', () => {
    const onComplete = vi.fn();
    render(<OtpInput value="" onChange={() => {}} onComplete={onComplete} />);
    '123456'.split('').forEach((d, i) => fireEvent.change(screen.getByLabelText(`Digit ${i + 1} dari 6`), { target: { value: d } }));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('123456');
  });

  it('Backspace on a filled box removes only that digit', () => {
    const onChange = vi.fn();
    render(<OtpInput value="1234" onChange={onChange} onComplete={() => {}} />);
    fireEvent.keyDown(screen.getByLabelText('Digit 2 dari 6'), { key: 'Backspace' });
    expect(onChange).toHaveBeenCalledWith('134');
  });
});
