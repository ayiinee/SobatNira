import * as Dialog from '@radix-ui/react-dialog';
import { Command } from 'cmdk';
import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { routeHref } from '../routes';
import { visibleNav } from './nav';

export function CommandPalette({ modules, tenants = [] }: { modules: string[]; tenants?: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        // Another modal (e.g. an action dialog) owns the keyboard; the palette's own dialog may still toggle shut.
        if (!open && document.querySelector('[role="dialog"]')) return;
        e.preventDefault(); setOpen((o) => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const go = (hash: string) => { location.hash = hash; setOpen(false); };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <button type="button" className="search-btn" onClick={() => setOpen(true)}>
        <Search size={14} aria-hidden />Cari<kbd>Ctrl K</kbd>
      </button>
      <Dialog.Portal>
        <Dialog.Overlay className="pal-overlay" />
        <Dialog.Content className="pal" aria-describedby={undefined}>
          <Dialog.Title className="sr-only">Cari halaman dan tenant</Dialog.Title>
          <Command>
            <Command.Input placeholder="Cari halaman atau tenant…" autoFocus />
            <Command.List>
              <Command.Empty>Tidak ada hasil.</Command.Empty>
              {visibleNav(modules).map((g) => (
                <Command.Group key={g.label} heading={g.label}>
                  {g.items.map((i) => (
                    <Command.Item key={i.route.name} value={i.label} onSelect={() => go(routeHref(i.route))}>
                      <i.icon size={16} aria-hidden />{i.label}
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
              {modules.includes('tenants') && tenants.length > 0 && (
                <Command.Group heading="Tenant">
                  {tenants.map((t) => (
                    <Command.Item key={t.id} value={`${t.name} ${t.id}`} onSelect={() => go(routeHref({ name: 'tenant', id: t.id }))}>{t.name}</Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
