export const distinct = (values: readonly string[]) => new Set(values).size === values.length;

export const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
