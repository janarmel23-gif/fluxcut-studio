// Every menu command, so the ✨ search box can find and run any of them by name.
const items = [];
/** path: "File › Export video…"; run(); pro: hidden from the Simple menus (still searchable). */
export function registerCommand(path, run, { pro = false, key = '' } = {}) { items.push({ path, run, pro, key }); }
export const commands = () => items;
