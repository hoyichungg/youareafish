type CatalogKey = {code: string; repeat: boolean; isComposing: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean};

/** Editable fields and other dialogs retain their native keyboard behavior. */
export function catalogShortcut(event: CatalogKey, editable: boolean, open: boolean, otherDialog: boolean): 'open' | 'close' | undefined {
  if (event.code !== 'KeyB' || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || editable || otherDialog) return;
  return open ? 'close' : 'open';
}
