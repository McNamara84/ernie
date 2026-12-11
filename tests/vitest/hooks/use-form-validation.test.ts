import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createValidationRule, useFormValidation } from '@/hooks/use-form-validation';

describe('useFormValidation', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    describe('Basic functionality', () => {
        it('initializes with empty state', () => {
            const { result } = renderHook(() => useFormValidation());

            expect(result.current.validationState).toEqual({
                fields: {},
                isValid: true,
                touchedCount: 0,
                invalidCount: 0,
            });
        });

        it('returns idle state for non-existent field', () => {
            const { result } = renderHook(() => useFormValidation());

            const fieldState = result.current.getFieldState('nonExistent');

            expect(fieldState).toEqual({
                status: 'idle',
                messages: [],
                touched: false,
                value: undefined,
            });
        });
    });

    describe('Field validation', () => {
        it('validates field with passing rule', () => {
            const { result } = renderHook(() => useFormValidation());

            const rule = createValidationRule<string>((value) => {
                if (!value) {
                    return { severity: 'error', message: 'Required' };
                }
                return { severity: 'success', message: 'Valid' };
            });

            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: 'test value',
                    rules: [rule],
                    immediate: true,
                });
            });

            const fieldState = result.current.getFieldState('test');
            expect(fieldState.status).toBe('valid');
            expect(fieldState.messages).toHaveLength(1);
            expect(fieldState.messages[0].severity).toBe('success');
        });

        it('validates field with failing rule', () => {
            const { result } = renderHook(() => useFormValidation());

            const rule = createValidationRule<string>((value) => {
                if (!value) {
                    return { severity: 'error', message: 'Required' };
                }
                return null;
            });

            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: '',
                    rules: [rule],
                    immediate: true,
                });
            });

            const fieldState = result.current.getFieldState('test');
            expect(fieldState.status).toBe('invalid');
            expect(fieldState.messages).toHaveLength(1);
            expect(fieldState.messages[0].severity).toBe('error');
        });

        it('handles multiple validation rules', () => {
            const { result } = renderHook(() => useFormValidation());

            const requiredRule = createValidationRule<string>((value) => {
                if (!value) {
                    return { severity: 'error', message: 'Required' };
                }
                return null;
            });

            const lengthRule = createValidationRule<string>((value) => {
                if (value && value.length < 5) {
                    return { severity: 'warning', message: 'Too short' };
                }
                return null;
            });

            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: 'abc',
                    rules: [requiredRule, lengthRule],
                    immediate: true,
                });
            });

            const fieldState = result.current.getFieldState('test');
            expect(fieldState.messages).toHaveLength(1);
            expect(fieldState.messages[0].message).toBe('Too short');
        });

        it('debounces validation when specified', () => {
            const { result } = renderHook(() => useFormValidation());

            const rule = createValidationRule<string>(
                (value) => {
                    return value ? { severity: 'success', message: 'Valid' } : null;
                },
                { debounce: 500 },
            );

            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: 'test',
                    rules: [rule],
                });
            });

            // Immediately after call, status should still be "idle" or "validating"
            let fieldState = result.current.getFieldState('test');
            expect(fieldState.status).not.toBe('valid');

            // After debounce, validation should be completed
            act(() => {
                vi.advanceTimersByTime(500);
            });

            fieldState = result.current.getFieldState('test');
            expect(fieldState.status).toBe('valid');
        });
    });

    describe('Touch tracking', () => {
        it('marks field as touched', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.markFieldTouched('test');
            });

            const fieldState = result.current.getFieldState('test');
            expect(fieldState.touched).toBe(true);
            expect(result.current.validationState.touchedCount).toBe(1);
        });

        it('does not increment touchedCount if field already touched', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.markFieldTouched('test');
                result.current.markFieldTouched('test');
            });

            expect(result.current.validationState.touchedCount).toBe(1);
        });
    });

    describe('Invalid count tracking', () => {
        it('tracks invalid fields count', () => {
            const { result } = renderHook(() => useFormValidation());

            const errorRule = createValidationRule<string>(() => ({
                severity: 'error',
                message: 'Error',
            }));

            act(() => {
                result.current.validateField({
                    fieldId: 'field1',
                    value: '',
                    rules: [errorRule],
                    immediate: true,
                });

                result.current.validateField({
                    fieldId: 'field2',
                    value: '',
                    rules: [errorRule],
                    immediate: true,
                });
            });

            expect(result.current.validationState.invalidCount).toBe(2);
            expect(result.current.validationState.isValid).toBe(false);
        });

        it('updates isValid when all errors are fixed', () => {
            const { result } = renderHook(() => useFormValidation());

            const conditionalRule = createValidationRule<string>((value) => {
                if (!value) {
                    return { severity: 'error', message: 'Required' };
                }
                return { severity: 'success', message: 'Valid' };
            });

            // Zuerst invalid
            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: '',
                    rules: [conditionalRule],
                    immediate: true,
                });
            });

            expect(result.current.validationState.isValid).toBe(false);

            // Dann valid
            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: 'filled',
                    rules: [conditionalRule],
                    immediate: true,
                });
            });

            expect(result.current.validationState.isValid).toBe(true);
            expect(result.current.validationState.invalidCount).toBe(0);
        });
    });

    describe('Helper functions', () => {
        it('hasFieldError should return true for fields with errors', () => {
            const { result } = renderHook(() => useFormValidation());

            const rule = createValidationRule<string>(() => ({
                severity: 'error',
                message: 'Error',
            }));

            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: '',
                    rules: [rule],
                    immediate: true,
                });
            });

            expect(result.current.hasFieldError('test')).toBe(true);
            expect(result.current.hasFieldError('nonExistent')).toBe(false);
        });

        it('getFieldMessages should return all messages for a field', () => {
            const { result } = renderHook(() => useFormValidation());

            const rules = [
                createValidationRule<string>(() => ({
                    severity: 'error',
                    message: 'Error message',
                })),
                createValidationRule<string>(() => ({
                    severity: 'warning',
                    message: 'Warning message',
                })),
            ];

            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: '',
                    rules,
                    immediate: true,
                });
            });

            const messages = result.current.getFieldMessages('test');
            expect(messages).toHaveLength(2);
            expect(messages[0].severity).toBe('error');
            expect(messages[1].severity).toBe('warning');
        });
    });

    describe('Reset functionality', () => {
        it('resets single field validation', () => {
            const { result } = renderHook(() => useFormValidation());

            const rule = createValidationRule<string>(() => ({
                severity: 'error',
                message: 'Error',
            }));

            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: '',
                    rules: [rule],
                    immediate: true,
                });
                result.current.markFieldTouched('test');
            });

            expect(result.current.validationState.invalidCount).toBe(1);

            act(() => {
                result.current.resetFieldValidation('test');
            });

            const fieldState = result.current.getFieldState('test');
            expect(fieldState.status).toBe('idle');
            expect(result.current.validationState.invalidCount).toBe(0);
        });

        it('resets all validation', () => {
            const { result } = renderHook(() => useFormValidation());

            const rule = createValidationRule<string>(() => ({
                severity: 'error',
                message: 'Error',
            }));

            act(() => {
                result.current.validateField({
                    fieldId: 'field1',
                    value: '',
                    rules: [rule],
                    immediate: true,
                });
                result.current.validateField({
                    fieldId: 'field2',
                    value: '',
                    rules: [rule],
                    immediate: true,
                });
                result.current.markFieldTouched('field1');
            });

            expect(result.current.validationState.invalidCount).toBe(2);

            act(() => {
                result.current.resetAllValidation();
            });

            expect(result.current.validationState).toEqual({
                fields: {},
                isValid: true,
                touchedCount: 0,
                invalidCount: 0,
            });
        });
    });

    describe('FormData context', () => {
        it('passes formData to validation rules', () => {
            const { result } = renderHook(() => useFormValidation());

            const contextualRule = createValidationRule<string>((value, formData) => {
                const context = formData as { minLength: number } | undefined;
                if (value && context && value.length < context.minLength) {
                    return {
                        severity: 'error',
                        message: `Must be at least ${context.minLength} characters`,
                    };
                }
                return null;
            });

            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: 'abc',
                    rules: [contextualRule],
                    formData: { minLength: 5 },
                    immediate: true,
                });
            });

            const messages = result.current.getFieldMessages('test');
            expect(messages).toHaveLength(1);
            expect(messages[0].message).toContain('5 characters');
        });
    });

    describe('setFieldErrors (backend error injection)', () => {
        it('injects external errors into field state', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'year', message: 'Publication Year is required.' },
                ]);
            });

            const fieldState = result.current.getFieldState('year');
            expect(fieldState.status).toBe('invalid');
            expect(fieldState.touched).toBe(true);
            expect(fieldState.messages).toHaveLength(1);
            expect(fieldState.messages[0].severity).toBe('error');
            expect(fieldState.messages[0].message).toBe('Publication Year is required.');
            expect(fieldState.messages[0].source).toBe('backend');
        });

        it('marks affected fields as touched', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'title', message: 'Title is required.' },
                ]);
            });

            expect(result.current.getFieldState('title').touched).toBe(true);
            expect(result.current.validationState.touchedCount).toBe(1);
        });

        it('increments invalidCount for each new invalid field', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'year', message: 'Year error' },
                    { fieldId: 'title', message: 'Title error' },
                ]);
            });

            expect(result.current.validationState.invalidCount).toBe(2);
            expect(result.current.validationState.isValid).toBe(false);
        });

        it('does not double-count already invalid fields', () => {
            const { result } = renderHook(() => useFormValidation());

            const errorRule = createValidationRule<string>(() => ({
                severity: 'error',
                message: 'Existing error',
            }));

            act(() => {
                result.current.validateField({
                    fieldId: 'year',
                    value: '',
                    rules: [errorRule],
                    immediate: true,
                });
            });

            expect(result.current.validationState.invalidCount).toBe(1);

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'year', message: 'Backend error' },
                ]);
            });

            // Should still be 1 since field was already invalid
            expect(result.current.validationState.invalidCount).toBe(1);
        });

        it('appends to existing messages', () => {
            const { result } = renderHook(() => useFormValidation());

            const warningRule = createValidationRule<string>(() => ({
                severity: 'warning',
                message: 'Existing warning',
            }));

            act(() => {
                result.current.validateField({
                    fieldId: 'doi',
                    value: 'test',
                    rules: [warningRule],
                    immediate: true,
                });
            });

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'doi', message: 'Backend error' },
                ]);
            });

            const messages = result.current.getFieldMessages('doi');
            expect(messages).toHaveLength(2);
            expect(messages[0].severity).toBe('warning');
            expect(messages[1].severity).toBe('error');
        });

        it('handles empty errors array', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.setFieldErrors([]);
            });

            expect(result.current.validationState.invalidCount).toBe(0);
            expect(result.current.validationState.isValid).toBe(true);
        });

        it('sets hasFieldError to true for injected fields', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'authors', message: 'Authors required' },
                ]);
            });

            expect(result.current.hasFieldError('authors')).toBe(true);
        });
    });

    describe('clearFieldErrors', () => {
        it('clears errors for a specific field', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'year', message: 'Year error' },
                    { fieldId: 'title', message: 'Title error' },
                ]);
            });

            expect(result.current.validationState.invalidCount).toBe(2);

            act(() => {
                result.current.clearFieldErrors('year');
            });

            expect(result.current.hasFieldError('year')).toBe(false);
            expect(result.current.hasFieldError('title')).toBe(true);
            expect(result.current.validationState.invalidCount).toBe(1);
        });

        it('resets field to idle state', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'year', message: 'Error' },
                ]);
            });

            act(() => {
                result.current.clearFieldErrors('year');
            });

            const fieldState = result.current.getFieldState('year');
            expect(fieldState.status).toBe('idle');
            expect(fieldState.messages).toHaveLength(0);
        });

        it('is safe to call on non-existent field', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.clearFieldErrors('nonExistent');
            });

            expect(result.current.validationState.isValid).toBe(true);
        });
    });

    describe('clearBackendErrors', () => {
        it('removes backend-injected errors from all fields', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'year', message: 'Year error' },
                    { fieldId: 'title', message: 'Title error' },
                ]);
            });

            expect(result.current.validationState.invalidCount).toBe(2);

            act(() => {
                result.current.clearBackendErrors();
            });

            expect(result.current.validationState.invalidCount).toBe(0);
            expect(result.current.validationState.isValid).toBe(true);
            expect(result.current.hasFieldError('year')).toBe(false);
            expect(result.current.hasFieldError('title')).toBe(false);
        });

        it('preserves client-side validation errors', () => {
            const { result } = renderHook(() => useFormValidation());

            const errorRule = createValidationRule<string>(() => ({
                severity: 'error',
                message: 'Client error',
            }));

            act(() => {
                result.current.validateField({
                    fieldId: 'doi',
                    value: '',
                    rules: [errorRule],
                    immediate: true,
                });
            });

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'doi', message: 'Backend error' },
                ]);
            });

            expect(result.current.getFieldMessages('doi')).toHaveLength(2);

            act(() => {
                result.current.clearBackendErrors();
            });

            const messages = result.current.getFieldMessages('doi');
            expect(messages).toHaveLength(1);
            expect(messages[0].message).toBe('Client error');
            expect(result.current.hasFieldError('doi')).toBe(true);
            expect(result.current.validationState.invalidCount).toBe(1);
        });

        it('is safe to call when no backend errors exist', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.clearBackendErrors();
            });

            expect(result.current.validationState.isValid).toBe(true);
        });
    });

    describe('source tagging', () => {
        it('tags injected backend errors with source: backend', () => {
            const { result } = renderHook(() => useFormValidation());

            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'year', message: 'Backend error' },
                ]);
            });

            const messages = result.current.getFieldMessages('year');
            expect(messages[0].source).toBe('backend');
        });

        it('does not tag client-side validation errors with source', () => {
            const { result } = renderHook(() => useFormValidation());

            const rule = createValidationRule<string>(() => ({
                severity: 'error',
                message: 'Client error',
            }));

            act(() => {
                result.current.validateField({
                    fieldId: 'test',
                    value: '',
                    rules: [rule],
                    immediate: true,
                });
            });

            const messages = result.current.getFieldMessages('test');
            expect(messages[0].source).toBeUndefined();
        });

        it('only clears backend errors when setFieldErrors is called again', () => {
            const { result } = renderHook(() => useFormValidation());

            const warningRule = createValidationRule<string>(() => ({
                severity: 'warning',
                message: 'Client warning',
            }));

            act(() => {
                result.current.validateField({
                    fieldId: 'doi',
                    value: 'test',
                    rules: [warningRule],
                    immediate: true,
                });
            });

            // First backend injection
            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'doi', message: 'Old backend error' },
                ]);
            });

            // Second backend injection (should replace old backend error, keep client warning)
            act(() => {
                result.current.setFieldErrors([
                    { fieldId: 'doi', message: 'New backend error' },
                ]);
            });

            const messages = result.current.getFieldMessages('doi');
            expect(messages).toHaveLength(2);
            expect(messages[0].message).toBe('Client warning');
            expect(messages[1].message).toBe('New backend error');
            expect(messages[1].source).toBe('backend');
        });
    });
});
