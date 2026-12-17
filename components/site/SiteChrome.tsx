import {Header, Footer} from '@/components/Layout';
import {siteConfig as config} from '@/lib/site-config';
import {uiStringsFor} from '@/lib/ui-strings';
import {AccountArea} from '@/components/AccountArea';
const t=uiStringsFor(config.language);
function Logo(){return <a className="brand" href="/">{config.brandLogo && <img src={config.brandLogo} alt="" width="36" height="36"/>}{config.brandName}</a>}
export function SiteHeader({currentPath}:{currentPath:string}){
 const links=[...(config.navGroups||[]).flatMap(group=>group.items),...config.nav].map(link=><a key={link.href} href={link.href} aria-current={currentPath===link.href?'page':undefined}>{link.label}</a>);
 return <><a className="skip" href="#main">{t.skipToContent}</a><Header brand={<Logo/>} links={links} menuLabel={t.menu} actions={config.runtimeRequirements?.requiresAuth ? <AccountArea/> : undefined}/></>
}
export function SiteFooter(){return <Footer><div className="credits"><Logo/><p>{config.footerNote}</p></div>{config.footerGroups?.map(group=><nav key={group.title} aria-label={group.title}><strong>{group.title}</strong>{group.links.map(link=><a key={link.href} href={link.href}>{link.label}</a>)}</nav>)}</Footer>}
