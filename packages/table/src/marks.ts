/** The mark of the choice of a class, or of the one class `key`: a class's key, or '' for every class. */
export const classMark = (key?: string) => 'table:class' + (key === undefined ? '' : '=' + key);
