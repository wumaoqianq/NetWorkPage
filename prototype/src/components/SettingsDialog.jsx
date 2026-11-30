import { Dialog } from './Dialog.jsx';
import { SettingsDialog as DemoSettingsDialog } from './DemoSettingsDialog.jsx';
import { DataSettings } from './DataSettings.jsx';
import { DevicesSettings } from './DevicesSettings.jsx';
import { AccountSettings } from './AccountSettings.jsx';
import { OrganizationSettings } from './OrganizationSettings.jsx';
import { AdminSettings } from './AdminSettings.jsx';
import { SharingSettings } from './SharingSettings.jsx';
import { UpdateSettings } from './UpdateSettings.jsx';
import { RecentVisitsModal } from './RecentVisitsModal.jsx';

const titles = {
  recent: '最近访问与高频统计',
  data: '资料与导入', categories: '管理网站分类', collections: '管理工作集',
  devices: '浏览器扩展', sharing: '分享链接', notifications: '站内通知',
  account: '我的账号', admin: '用户管理', updates: '系统更新',
};

export function SettingsDialog({ workspace, user, onUserUpdate, demo, extensionPresence, initialTab = 'data', onClose, onLogout, onSelect, onOpenSite, onVisitSite, onOpenMail }) {
  if (initialTab === 'recent') {
    return <Dialog title={titles.recent} onClose={onClose} wide>
      <div className="settings-content">
        <RecentVisitsModal workspace={workspace} demo={demo} onOpen={onVisitSite} onDetails={onOpenSite} onClose={onClose} />
      </div>
    </Dialog>;
  }
  if (demo) return <DemoSettingsDialog sites={workspace.sites} onClose={onClose} onReset={workspace.reset} onImport={workspace.importSites} notify={workspace.setToast} />;
  const requested = initialTab === 'organization' ? 'categories' : initialTab;
  const tab = Object.hasOwn(titles, requested) ? requested : 'data';
  if (!user.isAdmin && ['admin', 'updates'].includes(tab)) {
    return <Dialog title={titles[tab]} onClose={onClose}><p className="settings-content">此功能仅管理员可用。</p></Dialog>;
  }
  return <Dialog title={titles[tab]} onClose={onClose} wide>
    <div className="settings-content">
      {tab === 'data' && <DataSettings user={user} workspace={workspace} onConnectExtension={() => onSelect('devices')} />}
      {['categories', 'collections'].includes(tab) && <OrganizationSettings key={tab} section={tab} workspace={workspace} />}
      {tab === 'devices' && <DevicesSettings notify={workspace.setToast} presence={extensionPresence} />}
      {['sharing', 'notifications'].includes(tab) && <SharingSettings key={tab} workspace={workspace} section={tab} onOpenMail={onOpenMail} onOpenSite={id => { const s = workspace.sites.find(item => item.id === id); if (s && onOpenSite) onOpenSite(s); }} onOpenUpdates={user.isAdmin ? () => onSelect('updates') : undefined} onClose={onClose} />}
      {tab === 'account' && <AccountSettings user={user} onUserUpdate={onUserUpdate} onLogout={onLogout} notify={workspace.setToast} />}
      {tab === 'admin' && <AdminSettings user={user} notify={workspace.setToast} />}
      {tab === 'updates' && <UpdateSettings />}
    </div>
  </Dialog>;
}
