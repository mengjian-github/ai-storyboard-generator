'use client';
import {usePathname} from 'next/navigation';
import {Header, Footer} from '@/components/Layout';
import type {SiteConfig} from '@/lib/site-config';
import {uiStringsFor} from '@/lib/ui-strings';

function Logo({config}: {config: SiteConfig}) {
  return <a className="brand" href="/">{config.brandLogo && <img src={config.brandLogo} alt="" width="36" height="36"/>}{config.brandName}</a>;
}
export function SiteHeader({config}: {config: SiteConfig}) {
  const currentPath = usePathname();
  const t = uiStringsFor(config.language);
  const nav = [...(config.navGroups || []).flatMap(group => group.items), ...config.nav];
  const renderLink = (link: {href: string; label: string}) => <a key={link.href} href={link.href} aria-current={currentPath === link.href ? 'page' : undefined}>{link.label}</a>;
  const links = nav.filter(link => link.href !== '/contact/').map(renderLink);
  const more = nav.filter(link => link.href === '/contact/').map(renderLink);
  return <>
    <a className="skip" href="#main">{t.skipToContent}</a>
    <Header brand={<Logo config={config}/>} links={links} group={{label: t.contact, links: more}} menuLabel={t.menu}/>
  </>;
}
export function SiteFooter({config}: {config: SiteConfig}) {
  return <Footer>
    <div className="credits"><Logo config={config}/><p>{config.footerNote}</p></div>
    {config.footerGroups?.map(group => <nav key={group.title} aria-label={group.title}>
      <strong>{group.title}</strong>
      {group.links.map(link => <a key={link.href} href={link.href}>{link.label}</a>)}
    </nav>)}
  </Footer>;
}
