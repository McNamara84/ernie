import { Head, usePage } from '@inertiajs/react';
import {
    BarChart3,
    BookOpen,
    Braces,
    Calendar,
    ClipboardCheck,
    Coins,
    Database,
    Edit3,
    FileText,
    Globe,
    HelpCircle,
    Layers,
    LayoutTemplate,
    Link2,
    MapPin,
    MessageSquarePlus,
    Palette,
    Quote,
    Rocket,
    Settings,
    Sparkles,
    Tags,
    Type,
    Upload,
    Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { DocsActionReference } from '@/components/docs/docs-action-reference';
import { DocsCodeBlock } from '@/components/docs/docs-code-block';
import { DocsSection } from '@/components/docs/docs-section';
import { DocsSidebar, DocsSidebarMobile } from '@/components/docs/docs-sidebar';
import { type DocsTabId, DocsTabs } from '@/components/docs/docs-tabs';
import { WorkflowSteps, WorkflowSuccess } from '@/components/docs/workflow-steps';
import { Input } from '@/components/ui/input';
import { DOCS_ACTIONS, docsActionHref } from '@/data/docs-actions';
import { gfzDataServicesUrls } from '@/data/gfz-data-services';
import { SCROLL_TO_SECTION_OFFSET, useScrollSpy } from '@/hooks/use-scroll-spy';
import AppLayout from '@/layouts/app-layout';
import type { BreadcrumbItem, SharedData, UserRole } from '@/types';
import type { DataCiteDocsSettings, DocsCapabilities, DocSection, DocsSidebarItem, EditorSettings } from '@/types/docs';

interface DocsProps {
    userRole: UserRole;
    editorSettings: EditorSettings;
    dataCite: DataCiteDocsSettings;
    capabilities?: DocsCapabilities;
}

/**
 * Role hierarchy for permission checking
 */
const roleHierarchy: Record<UserRole, number> = {
    beginner: 1,
    curator: 2,
    group_leader: 3,
    admin: 4,
};

const CURRENT_DATACITE_METADATA_SCHEMA_VERSION = '4.7';
const LEGACY_ELMO_ENVELOPE_SCHEMA_VERSION = '4.6';
const NOT_CONFIGURED_LABEL = 'Not configured';

function formatConfiguredList(values: string[]): string {
    return values.length > 0 ? values.join(', ') : NOT_CONFIGURED_LABEL;
}

export default function Docs({ userRole, editorSettings, dataCite, capabilities }: DocsProps) {
    const { pathPrefix = '', publicCommunitiesEnabled } = usePage<SharedData>().props;
    const permissions = useMemo<DocsCapabilities>(
        () =>
            capabilities ?? {
                registerDoi: true,
                sendReviewLinks: userRole !== 'beginner',
                deleteResources: userRole !== 'beginner',
                deletePublishedResources: userRole === 'admin' || userRole === 'group_leader',
                manageLandingPages: true,
                updateDataCiteUrls: userRole === 'admin',
                manageUsers: userRole === 'admin' || userRole === 'group_leader',
                accessEditorSettings: userRole === 'admin' || userRole === 'group_leader',
                manageNews: userRole === 'admin' || userRole === 'group_leader',
            },
        [capabilities, userRole],
    );
    const initialParams = new URLSearchParams(window.location.search);
    const requestedTab = initialParams.get('tab');
    const [activeTab, setActiveTab] = useState<DocsTabId>(
        requestedTab === 'datasets' || requestedTab === 'physical-samples' ? requestedTab : 'getting-started',
    );
    const [navigationTarget, setNavigationTarget] = useState<string | null>(initialParams.get('section'));
    const [searchQuery, setSearchQuery] = useState('');

    useEffect(() => {
        const previousLanguage = document.documentElement.lang;
        document.documentElement.lang = 'en';
        return () => {
            document.documentElement.lang = previousLanguage;
        };
    }, []);

    const breadcrumbs: BreadcrumbItem[] = [
        {
            title: 'Documentation',
            href: '/docs',
        },
    ];

    const userRoleLevel = roleHierarchy[userRole] ?? 1;
    const visibleActions = useMemo(() => DOCS_ACTIONS.filter((action) => !action.capability || permissions[action.capability]), [permissions]);
    const editorActions = useMemo(() => visibleActions.filter((action) => action.area === 'editor'), [visibleActions]);
    const resourceActions = useMemo(() => visibleActions.filter((action) => action.area === 'resources'), [visibleActions]);
    const igsnActions = useMemo(() => visibleActions.filter((action) => action.area === 'igsns'), [visibleActions]);

    // ===========================================
    // TAB 1: Getting Started Sections
    // ===========================================
    const gettingStartedSections: DocSection[] = useMemo(
        () => [
            {
                id: 'welcome',
                title: 'Welcome',
                icon: Rocket,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Welcome to ERNIE</h3>
                        <p>
                            ERNIE is a DataCite v{CURRENT_DATACITE_METADATA_SCHEMA_VERSION} metadata editor for research data curation at GFZ
                            Helmholtz Centre. This documentation helps you find the workflows and features that matter for your daily work.
                        </p>

                        <h4>Your Role: {userRole}</h4>
                        <p>
                            Your current role is <strong>{userRole}</strong>. ERNIE only shows sections that match your permissions and the features
                            enabled in this installation.
                        </p>

                        <h4>Login & Navigation</h4>
                        <p>
                            After logging in at <code>/login</code>, you will be redirected to the Dashboard. The Dashboard is your central hub for:
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Using role-aware quick actions for common workflows</li>
                            <li>Uploading XML files from ELMO or DataCite JSON/JSON-LD files</li>
                            <li>Uploading IGSN CSV files for physical samples</li>
                            <li>Resuming the latest drafts directly from the start screen</li>
                            <li>Viewing compact operational statistics for datasets, IGSNs, drafts, and assistance</li>
                            <li>Reaching the import hub immediately from the first screen area instead of scrolling past large cards</li>
                        </ul>

                        {userRole === 'beginner' && (
                            <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900 dark:bg-emerald-950">
                                <p className="text-sm text-emerald-900 dark:text-emerald-100">
                                    <strong>Guided Tours:</strong> Beginners receive a role-specific product tour when they return to the Dashboard
                                    after logging in. Closing the tour does not mark it as completed, so it can be assigned again later.
                                </p>
                            </div>
                        )}

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Sidebar Counters:</strong> The main menu shows total counts on <strong>Resources List</strong> and{' '}
                                <strong>IGSNs List</strong>.
                                {roleHierarchy[userRole] >= roleHierarchy.group_leader && (
                                    <>
                                        {' '}
                                        The <strong>Assistance</strong> entry shows the number of pending suggestions.
                                    </>
                                )}
                                {roleHierarchy[userRole] >= roleHierarchy.curator && (
                                    <>
                                        {' '}
                                        The <strong>Assessment</strong> entry shows the current average FAIR score summary in the format{' '}
                                        <strong>Resources / IGSNs</strong>.
                                    </>
                                )}
                            </p>
                        </div>

                        {(userRole === 'admin' || userRole === 'group_leader') && (
                            <div className="mt-4 rounded-lg border border-violet-200 bg-violet-50 p-4 dark:border-violet-900 dark:bg-violet-950">
                                <p className="text-sm text-violet-900 dark:text-violet-100">
                                    <strong>Workspace Switcher:</strong> Use <strong>Curation</strong> for day-to-day metadata work and{' '}
                                    <strong>Administration</strong> for destinations such as Users, Statistics, Data Editor Settings, Landing Pages,
                                    Assistance, and Assessment. ERNIE remembers your last selected workspace locally.
                                </p>
                            </div>
                        )}

                        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                            <p className="text-sm text-slate-900 dark:text-slate-100">
                                <strong>Header Navigation:</strong> On screens narrower than 768px, the complete authenticated page header stays at
                                the top while you scroll, so the button that opens the main sidebar remains available on long pages. Breadcrumbs and
                                the font-size control remain visible with it. At 768px and above, the left sidebar remains available and the header
                                continues to scroll normally.
                            </p>
                        </div>

                        <div className="mt-4 rounded-lg border border-cyan-200 bg-cyan-50 p-4 dark:border-cyan-900 dark:bg-cyan-950">
                            <p className="text-sm text-cyan-900 dark:text-cyan-100">
                                <strong>Portal Shortcut:</strong> The authenticated sidebar now includes a <strong>Portal</strong> entry in the{' '}
                                <strong>Data Curation</strong> section. It opens the public Data Portal in a new browser tab, so you can switch
                                quickly from internal curation to published-record discovery without losing your current ERNIE workspace.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'choose-an-action',
                title: 'Choose an action',
                icon: ClipboardCheck,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Start with the result you need</h3>
                        <ul className="list-disc space-y-2 pl-5">
                            <li>
                                <a className="text-primary underline" href={docsActionHref('editor-save-draft')}>
                                    Save an incomplete draft in ERNIE
                                </a>
                            </li>
                            <li>
                                <a className="text-primary underline" href={docsActionHref('editor-validate')}>
                                    Validate and save in ERNIE without DataCite
                                </a>
                            </li>
                            {permissions.registerDoi && (
                                <>
                                    <li>
                                        <a className="text-primary underline" href={docsActionHref('editor-register')}>
                                            Publish a DOI and its landing page
                                        </a>
                                    </li>
                                    <li>
                                        <a className="text-primary underline" href={docsActionHref('resources-update-metadata')}>
                                            Update existing DOI metadata at DataCite
                                        </a>
                                    </li>
                                </>
                            )}
                            <li>
                                <a className="text-primary underline" href={docsActionHref('resources-actions')}>
                                    Review all Resources List actions
                                </a>
                            </li>
                        </ul>
                    </>
                ),
            },
            {
                id: 'changelog',
                title: 'Changelog',
                icon: BookOpen,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Review Release Changes and Their GitHub Context</h3>
                        <p>
                            After signing in, open <strong>Changelog</strong> from the ERNIE sidebar or visit <code>/changelog</code> to review the
                            changes in each release. Use the version list to jump to an entry.
                        </p>

                        <h4>Related GitHub References</h4>
                        <p>
                            When a changelog entry has known GitHub context, its <strong>Related</strong> row lists every associated issue and pull
                            request. Select an <strong>Issue #</strong> link to review the original requirement or problem report, or a{' '}
                            <strong>PR #</strong> link to review the implementation and code discussion. GitHub references open in a new browser tab
                            so your place in the changelog remains available. Entries without known references do not show a Related row.
                        </p>
                    </>
                ),
            },
            {
                id: 'in-app-feedback',
                title: 'Giving Feedback',
                icon: MessageSquarePlus,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Share Feedback from Any Internal Page</h3>
                        <p>
                            Positive feedback, problems, and improvement ideas are all useful. While signed in, open the main sidebar and select{' '}
                            <strong>Give feedback</strong> near the bottom. On a small screen, first use the menu button in the sticky page header to
                            open the sidebar. A dialog for a specific resource can also have its own <strong>Give feedback</strong> button.
                        </p>

                        <h4>Review and Submit</h4>
                        <ol className="list-inside list-decimal space-y-1">
                            <li>Choose the category that best describes your feedback.</li>
                            <li>Describe what worked well or what should change using at least 10 characters.</li>
                            <li>
                                Optionally select <strong>Attach screenshots</strong> or paste an image into the feedback field. You can attach up to
                                three PNG or JPEG images with a combined size of 5 MB. Review the previews and remove any images you do not want to
                                send.
                            </li>
                            <li>
                                Expand <strong>Technical details</strong> to review the context that will be included.
                            </li>
                            <li>
                                Select <strong>Send feedback</strong>. ERNIE queues the message for every active administrator.
                            </li>
                        </ol>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Included diagnostics:</strong> ERNIE shows the current page, browser, color mode, viewport, locale, timezone,
                                and up to the last 10 navigation or error events from this browser session before you submit. When the feedback is
                                about a specific saved resource, the details show its database ID. The email also includes a link to that resource in
                                the Data Editor. Diagnostics omit queries, fragments, email addresses, tokens, form contents, IP addresses, and global
                                server logs. ERNIE includes only the screenshots you select or paste.
                            </p>
                        </div>

                        <p className="mt-4">
                            Closing and reopening the dialog in the same context or encountering a submission error keeps your draft and attached
                            screenshots in memory so you can try again. A successful submission clears the draft and displays a confirmation.
                        </p>
                    </>
                ),
            },
            {
                id: 'profile-settings',
                title: 'Profile & Settings',
                icon: Palette,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Personal Settings</h3>
                        <p>
                            Open the user menu from your avatar in the page header and choose <strong>Settings</strong>. This opens your personal
                            profile settings at <code>/settings/profile</code>.
                        </p>
                        {permissions.accessEditorSettings && (
                            <p>
                                Admins and Group Leaders also have a <strong>Data Editor Settings</strong> entry. That page at{' '}
                                <code>/data-editor-settings</code> controls ERNIE configuration and is separate from your personal settings.
                            </p>
                        )}

                        <h4>Profile Settings</h4>
                        <p>
                            You can update your name under <code>/settings/profile</code>. To change your sign-in address, enter the new email address
                            and your current password, then select <strong>Save</strong>. Your profile shows the new address as pending. Keep using
                            your current address to sign in until you confirm the change.
                        </p>
                        <p>
                            Open the email sent to the new address and select <strong>Confirm email change</strong> on the page it links to. This
                            signs you out of all sessions. Sign in again with the new address and your existing password. ERNIE also sends a notice to
                            your previous address.
                        </p>
                        <p>
                            The confirmation link expires after one hour and can be used once. If the link expires or the email does not arrive,
                            submit the new address and your current password again in your profile. Each new request replaces the previous link.
                        </p>

                        <h4>Password</h4>
                        <p>
                            Change your password securely at <code>/settings/password</code>.
                        </p>

                        <h4>Appearance</h4>
                        <p>
                            Customize the visual appearance at <code>/settings/appearance</code>:
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Theme:</strong> Choose between Light, Dark, or System theme
                            </li>
                            <li>
                                <strong>Font Size:</strong> Adjust to Regular or Large for better readability
                            </li>
                        </ul>

                        <h4>Quick Font Size Toggle</h4>
                        <p>
                            For quick access, use the font size toggle button in the page header. Click the icon to switch instantly between regular
                            and large font sizes without opening Settings. Your preference is saved automatically.
                        </p>
                    </>
                ),
            },
            {
                id: 'curation-tracking',
                title: 'Curation Tracking',
                icon: Tags,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Checklist and handovers</h3>
                        <p>
                            Open Curation in the Data Editor after the first save. Eight manual checklist items and five automatic checks track the
                            work independently of the metadata form. Automatic checks follow saved metadata, the landing page, queued review emails
                            and confirmed DOI registration. They can become open again when the resource changes. A queued review is not a delivery
                            confirmation.
                        </p>
                        <p>
                            Choose <strong>Check all</strong> beside <strong>Hand over</strong> to immediately mark every open manual step as done.
                            Each completed step records who checked it and when. Steps marked Not applicable keep their reasons, and automatic checks
                            follow the saved evidence.
                        </p>
                        <p>
                            Beginners have read-only access to every curation function. Active Curators, Group Leaders and Admins can change the
                            checklist, assign a lead and colleagues, hand over responsibility, add notes and record data locations. Not applicable
                            requires a reason and is available only for the designated checklist items. Curation does not block publication.
                        </p>
                        <p>
                            A handover retains the previous lead as a member. New assignments to another colleague and selected @ mentions queue an
                            email. Only the author can edit or delete a note, for 24 hours after creation. Deleted notes leave a placeholder. Notes,
                            internal paths and workflow history are excluded from public metadata exports.
                        </p>
                        <h4>Working state and overview</h4>
                        <p>
                            Waiting for a reply, needing help and a deadline are independent. Help requires an explanation. Editing waiting details
                            keeps the start date; selecting a different waiting party starts a new waiting period. Waiting becomes overdue after 14
                            calendar days by default. A deadline becomes overdue the following day while the resource is unpublished.
                        </p>
                        <p>
                            Choose Tracking in the sidebar. The overview has In progress, Review, Embargo and Published tabs. My Resources includes
                            both lead and member assignments. Use Unassigned for drafts without a lead. Combine filters and sort orders, expand a row
                            for open items, the latest note and locations, or export all matching rows as CSV. My curation on the dashboard links to
                            open assignments across all tabs.
                        </p>
                        <p>
                            Saved new drafts start automatically; eligible creators become lead. Beginner drafts and unpublished imports start
                            unassigned. Existing published resources require Start curation. IGSNs are excluded. Tombstones keep readable history but
                            are inactive. Curation finishes when the resource is published, all applicable manual items are complete, and no waiting
                            or help request remains. Published records remain in the overview for 90 days, or longer while work is open. Historical
                            review or registration evidence is never invented.
                        </p>
                    </>
                ),
            },
            {
                id: 'completeness-badges',
                title: 'Completeness Badges',
                icon: Tags,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Understanding Completeness Badges</h3>
                        <p>
                            On the <code>/resources</code> page, each resource displays a completeness badge indicating the metadata quality:
                        </p>

                        <div className="mt-4 space-y-3">
                            <div className="flex items-center gap-3 rounded-lg border bg-card p-3">
                                <div className="rounded-full bg-green-500/20 px-3 py-1 text-sm font-medium text-green-700 dark:text-green-400">
                                    Complete
                                </div>
                                <span className="text-sm text-muted-foreground">All mandatory and recommended fields are filled</span>
                            </div>
                            <div className="flex items-center gap-3 rounded-lg border bg-card p-3">
                                <div className="rounded-full bg-yellow-500/20 px-3 py-1 text-sm font-medium text-yellow-700 dark:text-yellow-400">
                                    Partial
                                </div>
                                <span className="text-sm text-muted-foreground">Mandatory fields complete, some recommended fields missing</span>
                            </div>
                            <div className="flex items-center gap-3 rounded-lg border bg-card p-3">
                                <div className="rounded-full bg-red-500/20 px-3 py-1 text-sm font-medium text-red-700 dark:text-red-400">
                                    Incomplete
                                </div>
                                <span className="text-sm text-muted-foreground">Some mandatory fields are still missing</span>
                            </div>
                        </div>

                        <p className="mt-4">Click on a badge to see a detailed breakdown of which fields are complete and which need attention.</p>
                    </>
                ),
            },
            {
                id: 'user-management',
                capability: 'manageUsers',
                title: 'User Management',
                icon: Users,
                minRole: 'group_leader',
                content: (
                    <>
                        <h3>Managing Users</h3>
                        <p>
                            As a <strong>{userRole}</strong>, you have permission to manage users in the system.
                        </p>

                        <h4>Creating New Users</h4>
                        <p>
                            Navigate to <code>/users</code> and click <strong>"Add User"</strong>. Enter the new user's name and email in the dialog,
                            then submit it with <strong>"Create User"</strong>. The system will:
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                Create the account with <strong>Beginner</strong> role
                            </li>
                            <li>Send a personalized welcome email</li>
                            <li>Include a secure link (valid for 72 hours) to set their password</li>
                        </ul>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Link Expired?</strong> Users can request a new welcome link from the expired page by entering their email.
                            </p>
                        </div>

                        <h4>User Roles</h4>
                        <div className="mt-2 space-y-2">
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">Admin</h5>
                                <p className="text-sm text-muted-foreground">Full system access, manage all users, register production DOIs</p>
                            </div>
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">Group Leader</h5>
                                <p className="text-sm text-muted-foreground">
                                    Manage users, view statistics, editor settings, landing page management, production DOI registration
                                </p>
                            </div>
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">Curator</h5>
                                <p className="text-sm text-muted-foreground">
                                    Standard curation features, landing page management, production DOI registration
                                </p>
                            </div>
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">Beginner</h5>
                                <p className="text-sm text-muted-foreground">
                                    Training curation with landing pages and DataCite test DOI registration; destructive actions remain restricted
                                </p>
                            </div>
                        </div>

                        <h4>Reassign Guided Tours</h4>
                        <p>
                            On <code>/users</code>, admins and group leaders can reopen guided tours for <strong>Curator</strong> and{' '}
                            <strong>Beginner</strong> users. Use <strong>Assign Tours</strong> in the Actions column to choose one or more tours for a
                            user. Reassigned tours start automatically on the next login when the user reaches the Dashboard.
                        </p>
                        <p>
                            The dialog shows only tours that match the selected user role and also displays whether a tour is currently pending,
                            already in progress, or completed.
                        </p>

                        {userRole === 'group_leader' && (
                            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
                                <p className="text-sm text-amber-900 dark:text-amber-100">
                                    <strong>Restriction:</strong> Group Leaders cannot promote users to group_leader or admin roles.
                                </p>
                            </div>
                        )}
                    </>
                ),
            },
            {
                id: 'manage-news',
                capability: 'manageNews',
                title: 'Manage News',
                icon: FileText,
                minRole: 'group_leader',
                content: (
                    <>
                        <h3>Homepage News</h3>
                        <p>
                            Admins and Group Leaders open <strong>Administration → Configuration → Manage News</strong> at <code>/manage-news</code>{' '}
                            to edit the public homepage announcement.
                        </p>
                        <p>
                            Enter a separate title and Markdown text, then check the preview. Headings, bold and italic text, lists, links and
                            external HTTPS images are supported. Image syntax is <code>![description](https://example.org/image.jpg)</code>; HTML is
                            removed.
                        </p>
                        <p>
                            <strong>Save draft</strong> stores a new contribution without publishing it. For regular news, choose{' '}
                            <strong>Set as active</strong> in the saved list. Exactly one regular announcement remains active; select another before
                            archiving the current one. Saving changes to published or scheduled news affects their public display.
                        </p>
                        <p>
                            For a temporary announcement, set a start and end in <strong>Europe/Berlin</strong>, save it and choose{' '}
                            <strong>Schedule</strong>. It replaces the regular news from the start until the end, when the then active regular news
                            returns. Overlapping schedules are rejected; adjacent periods are allowed. During the autumn clock change, explicitly
                            choose +02:00 for the first occurrence of a repeated time or +01:00 for the second.
                        </p>
                        <p>
                            <strong>Cancel schedule</strong> stops a temporary replacement. <strong>Archive</strong> preserves a contribution and
                            cancels its schedule. Use <strong>Show archived news</strong> and <strong>Restore</strong> to reuse it as an unpublished
                            draft. Expired announcements stay stored. The public homepage selects its news on each request; already open pages update
                            on their next visit or reload.
                        </p>
                        <p>
                            If another session has changed the news, your edits remain in the form. Review or copy them before using{' '}
                            <strong>Reload latest version</strong>, which replaces the form with the current saved content.
                        </p>
                    </>
                ),
            },
            {
                id: 'editor-settings',
                capability: 'accessEditorSettings',
                title: 'Data Editor Settings',
                icon: Settings,
                minRole: 'group_leader',
                content: (
                    <>
                        <h3>Editor Configuration</h3>
                        <p>
                            You can configure the Data Editor at <code>/data-editor-settings</code> (Data Editor Settings). For Admins and Group
                            Leaders, the page is available from the <strong>Administration</strong> workspace in the authenticated sidebar, next to
                            other privileged destinations such as <strong>Users</strong>, <strong>Landing Pages</strong>, and role-specific operations
                            pages:
                        </p>

                        <h4>Page Layout and Saving</h4>
                        <p>
                            Settings are organized in a full-width accordion. All sections start collapsed on each new visit or full page reload.
                            Multiple sections can stay open independently. Each section heading offers actions to expand or collapse all settings
                            cards, using the same icons and tooltips as the editor. Unsaved values remain intact when you switch sections or collapse
                            all cards. Open sections remain open after saving and partial updates. Each section heading shows the summaries relevant
                            to its controls, such as item totals and ERNIE or ELMO activation counts where available.
                        </p>
                        <p>With reduced motion enabled on your device, settings sections open and close immediately.</p>
                        <p>
                            Changes to the editor tables and activation controls use the sticky <strong>Save changes</strong> action. Adding or
                            deleting <strong>Landing Page Domains</strong> and <strong>Communities</strong> is saved immediately instead.
                        </p>
                        <p>
                            In <strong>Thesauri</strong> and <strong>Persistent Identifiers</strong>, <strong>Check for Updates</strong> shows the
                            result in the row you checked. <strong>Update Now</strong> starts a background download immediately. To change a thesaurus
                            version, choose <strong>Change Version</strong>, enter the version, and select <strong>Save</strong>. A completed download
                            or a saved version change updates only the affected row. You keep your open sections, scroll position, and unsaved
                            activation settings. Use <strong>Save changes</strong> to apply those settings.
                        </p>

                        <h4>Configurable Options</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Resource Types:</strong> Enable/disable resource types for ERNIE and ELMO
                            </li>
                            <li>
                                <strong>Title Types:</strong> Configure available title types
                            </li>
                            <li>
                                <strong>Description Types:</strong> Configure available description types
                            </li>
                            <li>
                                <strong>Licenses:</strong> Enable/disable specific licenses
                            </li>
                            <li>
                                <strong>Languages:</strong> Configure available languages
                            </li>
                            <li>
                                <strong>Date Types:</strong> Enable/disable date type options
                            </li>
                            <li>
                                <strong>Contributor Roles:</strong> Configure roles and their person or institution categories
                            </li>
                            <li>
                                <strong>Relation and Identifier Types:</strong> Configure related identifier types and validation patterns
                            </li>
                            <li>
                                <strong>Thesauri:</strong> Manage GCMD vocabularies (Science Keywords, Platforms, Instruments), ICS
                                Chronostratigraphy, GEMET, Analytical Methods for Geochemistry and Cosmochemistry, European Science Vocabulary
                                (EuroSciVoc), and Multi-Scale Laboratories
                            </li>
                            <li>
                                <strong>Persistent Identifiers:</strong> Manage PID registries like PIDINST (B2INST + DataCite) for linking research
                                instruments, ROR for research organizations, and RAiD for research activities
                            </li>
                            <li>
                                <strong>Landing Page Domains:</strong> Manage the domains available for external landing pages
                            </li>
                            <li>
                                <strong>Communities:</strong> Manage the list of available communities for resource assignment
                            </li>
                        </ul>

                        <h4>Community Management</h4>
                        <p>The Communities section allows you to:</p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Add new communities by entering a name and clicking &quot;Add&quot;</li>
                            <li>View how many resources are assigned to each community</li>
                            <li>Rename any community, including one already assigned to resources or IGSNs. The assignments stay with it.</li>
                            <li>Delete communities that have no assigned resources (the delete button is disabled otherwise)</li>
                        </ul>

                        <h4>Bulk Selection</h4>
                        <p>
                            The settings tables for Resource Types, Title Types, Licenses, and Languages provide a <strong>header checkbox</strong> in
                            both the &quot;ERNIE active&quot; and &quot;ELMO active&quot; columns. The Date Types table only has an ERNIE header
                            checkbox (ELMO is not supported for Date Types). Use these checkboxes to select or deselect all options in a column at
                            once. When some options are selected and others are not, the checkbox shows an indeterminate state (—). The Thesauri
                            section provides an &quot;All ERNIE&quot; / &quot;All ELMO&quot; row at the top for the same purpose.
                        </p>

                        <h4>Thesaurus Management</h4>
                        <p>
                            Admins and Group Leaders receive a dashboard reminder each calendar quarter to review thesauri for updates. The reminder
                            opens and focuses the Thesauri card. After checking, use <strong>Mark this quarter&apos;s review as complete</strong> to
                            dismiss it for everyone until the next quarter, even if no updates are available. Opening the card or downloading a
                            vocabulary does not complete the review. This action saves immediately without saving other editor settings.
                        </p>
                        <p>The Thesauri section allows you to:</p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Enable/disable individual thesauri for ERNIE and/or ELMO</li>
                            <li>Check for updates by comparing local vs. remote counts</li>
                            <li>For MSL Laboratories, compare the resolved version and source revision even when the item count is unchanged</li>
                            <li>Trigger vocabulary updates with one click</li>
                            <li>Configure the vocabulary version for versioned thesauri (e.g. Analytical Methods)</li>
                        </ul>
                        <p>
                            A warning at the top of the page names vocabularies that are active in ERNIE, ELMO or ELMO-MSL but have not been
                            downloaded. To download them, use <strong>Check for Updates</strong> and then <strong>Update Now</strong> in the Thesauri
                            section.
                        </p>

                        <h4>Persistent Identifiers Management</h4>
                        <p>The Persistent Identifiers section allows you to manage PID registries:</p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>PIDINST (B2INST + DataCite):</strong> Instruments from B2INST and public DataCite Instrument records can be
                                linked to datasets as DataCite relatedIdentifiers with relationType &quot;IsCollectedBy&quot;
                            </li>
                            <li>
                                <strong>ROR (Research Organization Registry):</strong> Organization data used for affiliation lookups. The ROR dataset
                                is fetched from the Zenodo data dump and can be provided to ELMO via the API.
                            </li>
                            <li>
                                <strong>RAiD (Research Activity Identifier):</strong> Public research activity records discovered through DataCite.
                                RAiD projects can be updated from Data Editor Settings and provided to ELMO via the API.
                            </li>
                            <li>Enable/disable PID registries for ERNIE and/or ELMO independently</li>
                            <li>Check registry counts for possible updates</li>
                            <li>Trigger background downloads of the full vocabulary data</li>
                        </ul>

                        <h4>Refresh the Instrument Registry</h4>
                        <p>
                            In <strong>Data Editor Settings → Persistent Identifiers → PIDINST</strong>, use <strong>Check for Updates</strong> to
                            compare B2INST and DataCite record counts separately with the last successful synchronization. Source counts include
                            excluded and overlapping records; the local count shows the instruments offered after merging. Equal DOIs appear once with
                            B2INST metadata. Older lists require one full refresh to include DataCite.
                        </p>
                        <p>
                            An unchanged count does not prove that instrument metadata is current. Admins and Group Leaders can select{' '}
                            <strong>Update Now</strong> even when the count is unchanged or without checking first. Wait for the background job to
                            finish and review its result. The displayed count comes from the published list, and the date records the last content
                            change, so it can remain unchanged after a successful refresh. Existing instrument links in datasets are preserved.
                        </p>
                        <p>
                            If the result says that the list was published but cache refresh remains pending, the new instrument list has already been
                            saved. Ask an administrator to resolve the cache or ELMO configuration problem and retry the cache refresh using the
                            recovery command in System Administration.
                        </p>
                        <p>
                            Wait for the update to finish successfully. If either source fails or is incomplete, ERNIE keeps the entire previous
                            registry. After a successful update, users with an open editor can click <strong>Resolve names again</strong> in{' '}
                            <strong>Used Instruments</strong> without discarding their unsaved work. Save the resource normally to retain newly
                            resolved names.
                        </p>
                        <p>
                            After installing the combined registry update, refresh PIDINST once to include DataCite instruments and identifier
                            information. If PIDINST is disabled for ERNIE, enable it and save the activation change before retrying name resolution.
                        </p>
                    </>
                ),
            },
            {
                id: 'system-administration',
                title: 'System Administration',
                icon: Settings,
                minRole: 'admin',
                content: (
                    <>
                        <h3>System Administration</h3>
                        <p>Command-line tools for system maintenance:</p>

                        <h4>First User Creation</h4>
                        <DocsCodeBlock code="php artisan add-user <name> <email> <password>" />
                        <p className="text-sm text-muted-foreground">The first user automatically becomes admin.</p>

                        <h4>Update SPDX Licenses</h4>
                        <DocsCodeBlock code="php artisan spdx:sync-licenses" />
                        <p className="text-sm text-muted-foreground">Run monthly to keep the license database current.</p>

                        <h4>Update GCMD Vocabularies (CLI)</h4>
                        <DocsCodeBlock code="php artisan get-gcmd-science-keywords" />
                        <DocsCodeBlock code="php artisan get-gcmd-platforms" />
                        <DocsCodeBlock code="php artisan get-gcmd-instruments" />

                        <h4>Update ICS Chronostratigraphy (CLI)</h4>
                        <DocsCodeBlock code="php artisan get-chronostrat-timescale" />
                        <p className="text-sm text-muted-foreground">
                            Downloads the International Chronostratigraphic Chart from the ARDC Linked Data API. Can also be triggered from Data
                            Editor Settings.
                        </p>

                        <h4>Update GEMET Thesaurus (CLI)</h4>
                        <DocsCodeBlock code="php artisan get-gemet-thesaurus" />
                        <p className="text-sm text-muted-foreground">
                            Downloads the GEMET vocabulary from the EIONET REST API. Can also be triggered from Data Editor Settings.
                        </p>

                        <h4>Update Analytical Methods (CLI)</h4>
                        <DocsCodeBlock code="php artisan get-analytical-methods" />
                        <p className="text-sm text-muted-foreground">
                            Downloads the Analytical Methods for Geochemistry and Cosmochemistry vocabulary from the ARDC Linked Data API
                            (EarthChem/GEOROC). The vocabulary version can be configured in Data Editor Settings. Can also be triggered from Data
                            Editor Settings.
                        </p>

                        <h4>Update European Science Vocabulary (CLI)</h4>
                        <DocsCodeBlock code="php artisan get-euroscivoc" />
                        <p className="text-sm text-muted-foreground">
                            Downloads the European Science Vocabulary (EuroSciVoc) from the Publications Office of the European Union. EuroSciVoc is a
                            taxonomy of fields of science based on the OECD Frascati Manual. Can also be triggered from Data Editor Settings.
                        </p>

                        <h4>Update CGI Simple Lithology (CLI)</h4>
                        <DocsCodeBlock code="php artisan get-cgi-simple-lithology" />
                        <p className="text-sm text-muted-foreground">
                            Downloads and validates CGI Simple Lithology from the official CGI vocabulary SPARQL API. The previous local copy remains
                            available if a download or validation fails. Can also be triggered from Data Editor Settings.
                        </p>

                        <h4>Update PIDINST Instruments (CLI)</h4>
                        <p>
                            Synchronizes public, published, current B2INST v3 instruments and worldwide public DataCite records of type Instrument. A
                            full refresh also checks metadata changes when the record count is unchanged. Run these commands in the application
                            container.
                        </p>
                        <p>Preview the synchronization and review the report before publishing:</p>
                        <DocsCodeBlock code="php artisan get-pid4inst-instruments --dry-run" />
                        <p>
                            The report includes counts per source, duplicate DOIs, exclusions, additions, removals, metadata changes and PID changes.
                            A dry run leaves the published list unchanged and sends no ELMO refresh requests; it may populate short-lived Handle
                            lookup caches.
                        </p>
                        <p>Publish the validated list and request refreshes for enabled ELMO targets:</p>
                        <DocsCodeBlock code="php artisan get-pid4inst-instruments" />
                        <p>
                            The list is replaced only after the complete candidate passes validation. A fetch, validation or file publication failure
                            keeps the previous list available. Changed lists retain a backup in <code>pid4inst-instruments.json.previous</code>.
                            Existing instrument links in datasets are never rewritten by this command.
                        </p>
                        <p>
                            Check the report even when the command exits successfully. If <code>published</code> and <code>refreshPending</code> are
                            both <code>true</code>, publication succeeded but cache invalidation or ELMO refresh dispatch needs attention. Correct the
                            cache, credentials or queue configuration problem, then retry without downloading the registry again:
                        </p>
                        <DocsCodeBlock code="php artisan get-pid4inst-instruments --refresh-caches" />
                        <p>
                            This retry uses the already published list. For enabled targets, a successful request means that ELMO refresh jobs were
                            queued; check their logs for delivery failures. Retrying can queue another refresh for targets already notified. Use{' '}
                            <code>--dry-run</code> and <code>--refresh-caches</code> separately; they cannot be combined.
                        </p>

                        <h4>Update ROR Affiliations (CLI)</h4>
                        <DocsCodeBlock code="php artisan get-ror-ids" />
                        <p className="text-sm text-muted-foreground">
                            Downloads the full ROR data dump from Zenodo. Can also be triggered from Data Editor Settings.
                        </p>

                        <h4>Update RAiD Projects (CLI)</h4>
                        <DocsCodeBlock code="php artisan get-raid-projects" />
                        <p className="text-sm text-muted-foreground">
                            Downloads the public RAiD project records of all registration agencies registered at DataCite and stores each RAiD once. A
                            download link is only stored for RAiDs of the Australian Research Data Commons. The DataCite query can be changed with{' '}
                            <code>RAID_DATACITE_QUERY</code>. Can also be triggered from Data Editor Settings.
                        </p>

                        <h4>Update MSL Keywords</h4>
                        <DocsCodeBlock code="php artisan get-msl-keywords" />

                        <h4>Update MSL Laboratories</h4>
                        <DocsCodeBlock code="php artisan get-msl-laboratories" />
                        <p className="text-sm text-muted-foreground">
                            Resolves the newest stable version from the Utrecht University vocabulary repository, validates it, and replaces the local
                            laboratory vocabulary only after a successful download. Run this command once after the feature is first deployed, or
                            perform the first update from the Thesauri card in Data Editor Settings. Until then, the vocabulary is reported as
                            unavailable even when its ERNIE or ELMO toggle is enabled.
                        </p>

                        <h4>Backfill Related Work Citation Labels</h4>
                        <DocsCodeBlock code="php artisan related-identifiers:hydrate-citation-labels" />
                        <p className="text-sm text-muted-foreground">
                            ERNIE runs this command every night at 04:30 UTC. Run it yourself if you do not want to wait. It hydrates missing citation
                            labels for already stored DOI- and URL-based related identifiers without overwriting labels that were curated manually.
                            DOI labels use the configured DOI metadata providers. DOI resolver URLs are supported; other URLs remain without an
                            automatic label when no citation has been supplied. Existing and manually curated labels are preserved.
                        </p>
                        <DocsCodeBlock code="php artisan related-identifiers:hydrate-citation-labels --limit=500" />
                        <DocsCodeBlock code="php artisan related-identifiers:hydrate-citation-labels --limit=500 --after-id=12345" />
                        <p className="text-sm text-muted-foreground">
                            Use <code>--limit</code> to process large installations in smaller batches during low-traffic maintenance windows. When
                            more rows remain, the command prints the next invocation with an <code>--after-id</code> cursor. Always use that printed
                            cursor for the following batch so unresolved URLs do not cause later rows to be selected repeatedly.
                        </p>

                        <h4>Audit Legacy IGSN Handles</h4>
                        <DocsCodeBlock code="php artisan igsn:audit-legacy-handles" />
                        <DocsCodeBlock code="php artisan igsn:audit-legacy-handles --batch=20 --output=/path/to/report.json" />
                        <p className="text-sm text-muted-foreground">
                            This read-only command checks published legacy IGSN identity Handles against the official Handle API. Use{' '}
                            <code>--batch</code> to control concurrent requests per batch (values are constrained to 1–50) and <code>--output</code>{' '}
                            to write a JSON report containing counts and failure details. It exits successfully only when every Handle resolves and
                            the optional report can be written; missing Handles, transient or unknown responses, and report write errors produce a
                            failure exit code.
                        </p>

                        <h4>DataCite Configuration</h4>
                        <p>
                            Configure DataCite API credentials in your <code>.env</code> file:
                        </p>
                        <DocsCodeBlock
                            code={`DATACITE_TEST_MODE=true
DATACITE_TEST_USERNAME=your_test_username
DATACITE_TEST_PASSWORD=your_test_password`}
                            language="bash"
                        />
                    </>
                ),
            },
            {
                id: 'application-logs',
                title: 'Application Logs',
                icon: FileText,
                minRole: 'admin',
                content: (
                    <>
                        <h3>Monitoring the Server and Viewing Application Logs</h3>
                        <p>
                            Administrators can open <strong>Logs</strong> from the <strong>Administration</strong> workspace or go directly to{' '}
                            <code>/logs</code>. The page has three tabs: <strong>Logs</strong> lists recent application events with level and text
                            filters, <strong>Background jobs</strong> shows what ERNIE is processing, and <strong>System</strong> shows public traffic
                            and the CPU and memory utilization of the entire host VM. The address contains the open tab, so you can bookmark it.
                        </p>

                        <h4>Review user activity</h4>
                        <p>
                            The <strong>Application Logs</strong> card includes successful user actions on resources, IGSNs, and landing pages as
                            English <strong>Info</strong> entries. These cover metadata edits, imports, identifier registration, landing-page and FTP
                            changes, tombstones, metadata exports, and review-link emails queued for delivery. Each record identifies the user and
                            dataset and names changed fields. Batch operations include individual successful records and a summary. An IGSN CSV import
                            has only the summary, with the file name and the number of created, failed, and unprocessed samples.
                        </p>
                        <p>
                            Select <strong>Info</strong> in the level filter and search for a user, dataset title, or DOI. Use{' '}
                            <strong>Open dataset</strong> beside an entry to return to the editor or the matching IGSN search, and{' '}
                            <strong>DOI</strong> to open the production DOI resolver when available. Deleted datasets have no dataset link; DataCite
                            test-mode events have no production DOI link. Unchanged saves and failed actions do not create success activity entries;
                            failures remain visible in ordinary warning and error logs.
                        </p>
                        <p>
                            The table combines single and daily application logs, newest first, within a shared <strong>50 MB</strong> window. All
                            timestamps are in <strong>UTC</strong>. A notice appears when older retained history falls outside this viewer limit.
                            Filters apply within that window. Use the download menu to inspect retained entries outside the window; downloads follow
                            the selected period and are independent of the table filters and viewer limit.
                        </p>

                        <h4>Follow background jobs</h4>
                        <p>
                            Open the <strong>Background jobs</strong> tab to see running, paused, and waiting jobs, for example IGSN registrations,
                            assessments, assistant discoveries, thesaurus updates, database dumps, and outgoing emails. The number on the tab counts
                            these active jobs. The list updates every 5 seconds while jobs are active and every 30 seconds otherwise.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                A large run appears as one entry with its progress and failed items, even if ERNIE processes it in many steps.{' '}
                                <strong>Waiting steps by queue</strong> counts the steps that are due but not started yet. A growing age of the oldest
                                step can mean that the worker of this queue is not running.
                            </li>
                            <li>
                                <strong>Recently finished</strong> shows result, time, duration, and who started the job. Filter it by status or job
                                type. Entries are normally kept for 30 days. <strong>System</strong> means that ERNIE started the job itself or that
                                the user account no longer exists.
                            </li>
                            <li>
                                Small jobs that run once per record, such as IGSN publication checks, are combined into one entry per hour. Failed
                                ones still have an entry of their own.
                            </li>
                            <li>
                                <strong>Schedule</strong> marks tasks that ERNIE runs at fixed times, for example license updates, COUNTER statistics,
                                and cleanups. Tasks that run more than once an hour are not listed, because they would hide everything else. Of a task
                                that runs every hour, only the latest successful execution is listed, together with all failed ones.
                            </li>
                            <li>
                                <strong>Interrupted</strong> means that a job or task disappeared without a result, for example because its queue was
                                cleared or the server was restarted.
                            </li>
                            <li>
                                Error messages are shortened, and passwords, access keys, and email addresses are removed. Search the{' '}
                                <strong>Logs</strong> tab for the details.
                            </li>
                        </ul>

                        <h4>Cancel or retry a background job</h4>
                        <p>
                            Use <strong>Cancel</strong> or <strong>Retry</strong> beside a job in the <strong>Background jobs</strong> tab. A dialog
                            explains the effect before anything happens. If an action is not available, a note below the job gives the reason.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Waiting jobs</strong> are removed from their queue and do not start. This applies to assistant discoveries,
                                thesaurus and PID updates, database dumps, and ELMO cache refreshes.
                            </li>
                            <li>
                                <strong>Running</strong> assistant discoveries and runs stop at the next safe point, which can take a moment.
                                Suggestions and results stored so far are kept, and changes already made at DataCite are not reverted. Updates,
                                database dumps, and cache refreshes cannot be cancelled once they have started.
                            </li>
                            <li>
                                <strong>Retry</strong> starts a failed discovery or update as a new job, and repeats failed cache refreshes and DOI or
                                IGSN checks. For assessments, IGSN registrations, and DataCite URL updates, it repeats only the failed items.
                            </li>
                            <li>
                                Emails, embargo and tombstone updates, IGSN CSV imports, landing page setups, and scheduled tasks can be neither
                                cancelled nor retried here, because this could deliver messages twice or leave incomplete data.
                            </li>
                        </ul>
                        <p>
                            The page where a cancelled job was started reports <strong>Cancelled by an administrator</strong>. Pause or resume a run
                            on that page; the job name links to it if there is one.
                        </p>

                        <h4>Review VM utilization</h4>
                        <p>
                            Open the <strong>System</strong> tab and use <strong>Last 24 hours</strong> or <strong>Last 7 days</strong> to switch both
                            percentage charts. Current values and the latest sample time appear above the charts. A Collecting state is expected
                            immediately after deployment or a VM restart, while Stale indicates that the scheduler has not stored a sample for more
                            than three minutes. Missing measurements remain visible as gaps.
                        </p>

                        <h4>Plan maintenance with public traffic</h4>
                        <p>
                            On the <strong>System</strong> tab, <strong>Public traffic by weekday and hour</strong> estimates unique signed-out,
                            non-bot visitors to published landing pages and the DOI and IGSN portals. The values are historical averages in{' '}
                            <strong>Europe/Berlin</strong>, not a live count of currently active visitors.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                Choose <strong>Last 4 weeks</strong>, <strong>Last 12 weeks</strong>, or <strong>Last 52 weeks</strong>. Twelve weeks
                                is the default. Collection starts without a historical backfill, so the effective period can initially be shorter.
                            </li>
                            <li>
                                Each heatmap cell is the average combined visitor estimate for one weekday and local-hour window. The landing-page and
                                portal values can overlap and must not be added together.
                            </li>
                            <li>
                                <strong>Collecting</strong> means that at least one complete observation is still missing from the 168 weekly cells;
                                quietest and busiest recommendations remain hidden until that coverage exists. <strong>Disabled</strong> means no new
                                traffic is being collected.
                            </li>
                            <li>
                                Unavailable or incomplete hours are excluded instead of treated as zero. Review the complete-hour count, excluded-hour
                                count, and low-sample warning before scheduling downtime from a developing pattern.
                            </li>
                        </ul>
                        <p>
                            Prefer a recurring window from <strong>Quietest windows</strong> and avoid the listed peaks, while still accounting for
                            one-off events that historical averages cannot predict.
                        </p>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Privacy:</strong> The analytics recorder does not store raw IP addresses or user agents. A derived HMAC
                                identifier exists only in short-lived shared-cache key names and expires shortly after its UTC hour; only hourly
                                aggregate counts persist in MySQL.
                            </p>
                        </div>

                        <h4>Download a rolling log period</h4>
                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Open the download menu">
                                <p>
                                    Select <strong>Download</strong> beside the Refresh action on the <strong>Logs</strong> tab.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Choose the period">
                                <p>
                                    Select <strong>Last 24 hours</strong>, <strong>Last 7 days</strong>, or <strong>Last 30 days</strong>. Each period
                                    is calculated from the download time in UTC.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Save the text file">
                                <p>
                                    The browser downloads a TXT file containing the available entries in chronological order, including multiline
                                    context and stack traces.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <p className="mt-4">
                            Downloads always include every available application-log entry in the selected period. The current table's level and
                            search filters do not limit the file. A 30-day export can only include logs that are still retained on the server.
                        </p>

                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
                            <p className="text-sm text-amber-900 dark:text-amber-100">
                                <strong>Sensitive data:</strong> Application logs can contain internal details. Store downloaded files securely and
                                share them only with authorized recipients.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'statistics-dashboard',
                title: 'Statistics',
                icon: BarChart3,
                minRole: 'group_leader',
                content: (
                    <>
                        <h3>Public Engagement Statistics</h3>
                        <p>
                            The <strong>Statistics</strong> page (<code>/statistics</code>) is available to Admins and Group Leaders in the{' '}
                            <strong>Administration</strong> workspace of the sidebar. The COUNTER dashboard summarizes public usage since an
                            administrator explicitly activated collection for this environment. Deployment alone does not start COUNTER collection.
                        </p>

                        <h4>What is counted</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Investigations</strong> include successful visits to published landing pages, public metadata retrievals, and
                                download-link clicks.
                            </li>
                            <li>
                                <strong>Requests / Download clicks</strong> count real download targets in the <strong>Files</strong> section,
                                including additional curator-defined download links. A download also counts as an investigation. These are clicks, not
                                confirmation of completed external file transfers. IGSNs have investigations only.
                            </li>
                            <li>
                                <strong>Portal searches</strong> submitted explicitly through the public <code>/doi-search</code> or{' '}
                                <code>/igsn-search</code> search box or a direct search URL. Successful searches with no results also count; filter
                                changes and pagination do not.
                            </li>
                        </ul>

                        <h4>What is excluded</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Signed-in users, preview and review links, drafts, and external landing pages</li>
                            <li>HEAD requests, failed responses, prefetches, and known crawlers, independently of bot-protection settings</li>
                            <li>Repeated actions for the same target and event type within 30 seconds</li>
                        </ul>

                        <h4>Select metrics and access methods</h4>
                        <p>
                            Keep <strong>Period</strong> on <strong>COUNTER</strong> and choose <strong>Unique</strong> or <strong>Total</strong>{' '}
                            under <strong>Landing page metric</strong>. Unique counts one session per resource and metric in each UTC hour; Total
                            counts actions after repeat filtering. The <strong>Access method</strong> filter separates <strong>Regular</strong> access
                            from <strong>Machine</strong> clients such as curl and Python. Portal searches use filtered counts, have no unique metric,
                            and follow only the access-method filter.
                        </p>
                        <p>
                            Public DOI and IGSN landing pages show a <strong>Usage</strong> module with unique regular views, up to twelve monthly
                            values, and an expandable <strong>Monthly data table</strong>. DOI pages also show download clicks. The{' '}
                            <a href="/usage-statistics" className="underline">
                                How we count
                            </a>{' '}
                            page explains the counting rules and links the privacy policy. When opened from Statistics, it offers links to the public
                            Data Portal and IGSN Portal.
                        </p>

                        <h4>Dashboard modules</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Overview cards for investigations, download clicks, portal searches, and tracked landing pages</li>
                            <li>Daily trend charts for up to 14 completed UTC days</li>
                            <li>Top landing pages by views and by download clicks</li>
                            <li>Top normalized portal search terms</li>
                            <li>Separate engagement split for regular resources and Physical Objects</li>
                        </ul>

                        <h4>Historical counters and CSV export</h4>
                        <p>
                            Select <strong>Before COUNTER</strong> under <strong>Period</strong> to inspect the earlier counters. They freeze at
                            activation, remain separate, and are never converted into COUNTER metrics. Metric/access-method filters and the COUNTER
                            CSV export are unavailable in this historical view.
                        </p>
                        <p>
                            In the COUNTER view, optionally set <strong>From month</strong> and <strong>To month</strong>, then select{' '}
                            <strong>Export monthly CSV</strong>. Blank dates export all months. The export includes all four resource metrics
                            (total/unique investigations and total/unique requests) for the selected access method, regardless of the Unique/Total
                            display filter. Request metrics remain empty for IGSNs.
                        </p>
                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Data freshness:</strong> Completed UTC days are aggregated nightly. Check <strong>Data through</strong> and{' '}
                                <strong>Last aggregated</strong> before interpreting totals. Before activation or the first aggregation, the page
                                shows the corresponding status. Partial months, missing observations, and paused collection are identified; incomplete
                                totals may understate usage.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'counter-operations',
                title: 'COUNTER Operations',
                icon: BarChart3,
                minRole: 'admin',
                content: (
                    <>
                        <h3>Activate and Monitor COUNTER Collection</h3>
                        <p>
                            An administrator with server access activates each environment separately after deployment and migrations. Configure a
                            dedicated random <code>COUNTER_SESSION_SECRET</code> of at least 32 characters on every app and scheduler instance; use a
                            different secret for Stage and Production. Recreate the containers and refresh the configuration cache through the normal
                            deployment process before activating.
                        </p>
                        <DocsCodeBlock code={'php artisan counter:activate\nphp artisan counter:tracking status'} />
                        <p>
                            Prefer a UTC day boundary. Activation preserves the original start time permanently and freezes all legacy writers.
                            Repeating activation keeps that start time. Existing counters are not imported. Verify that the scheduler runs: daily
                            aggregation is scheduled for 00:15 UTC, and raw events are removed after aggregation and within seven days.
                        </p>
                        <p>
                            Monitor the data-through date, last aggregation time, and incomplete days. Use{' '}
                            <code>php artisan counter:tracking pause</code> before maintenance and <code>php artisan counter:tracking resume</code>{' '}
                            afterwards. Pausing marks affected days incomplete and never restarts legacy counters. If aggregation fails, retry{' '}
                            <code>php artisan counter:aggregate</code>; finalized days are not counted twice.
                        </p>
                    </>
                ),
            },
            {
                id: 'assistance',
                title: 'Assistance',
                icon: Sparkles,
                minRole: 'group_leader',
                content: (
                    <>
                        <h3>Metadata Enrichment Assistance</h3>
                        <p>
                            The <strong>Assistance</strong> page (<code>/assistance</code>) is available to Admins and Group Leaders in the{' '}
                            <strong>Administration</strong> workspace of the sidebar. Use it to discover and fix missing metadata across all
                            resources. Each assistant module focuses on one type of enrichment.
                        </p>

                        <p>
                            In the <strong>By assistant</strong> view, each assistant section can be collapsed independently. A collapsed section
                            shows the assistant name and the number of resources with suggestions; it deliberately does not show the usually larger
                            number of individual suggestions. Use <strong>Collapse all</strong> or <strong>Expand all</strong> to change every
                            assistant section at once. ERNIE saves these section states in your user profile and restores them the next time you open
                            Assistance, including on another browser or device.
                        </p>

                        <h4>Filter Pending Suggestions</h4>
                        <p>
                            Use the <strong>DOI</strong> field to show only pending suggestions that would affect one exact resource. You may enter a
                            bare DOI or a <code>doi.org</code> URL; ERNIE normalizes the value before matching it. The <strong>Community</strong>{' '}
                            dropdown lists only communities that have resources affected by at least one pending suggestion. When both filters are
                            selected, the same affected resource must match both. The filters apply to the <strong>All assistants</strong> and{' '}
                            <strong>By assistant</strong> views, their counts, and their pagination. Use <strong>Clear all</strong> to return to the
                            complete review backlog.
                        </p>
                        <p>
                            ORCID and ROR suggestions can affect more than the resource on which they were discovered because a person or institution
                            may be shared by several resources. Such results remain grouped under the suggestion&apos;s origin resource and are marked{' '}
                            <strong>Indirect match</strong>; the label identifies the DOI or Community resource that would also be changed. Running
                            checks and the Assistance sidebar badge continue to cover the complete backlog, independent of these display filters.
                        </p>

                        <h4>Available Assistants</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Relation Type Correction</strong> – Compares existing DOI relations with current DataCite and Crossref
                                registration metadata. Review the current and proposed types from the resource&apos;s perspective, the rationale,
                                confidence, and source evidence. Accept changes only that related identifier&apos;s type; linked local resources are
                                reviewed independently. Decline suppresses the same material context, while changed metadata may produce a new
                                proposal. Both actions retain a permanent review record. Changed previews must be checked again before acting.
                            </li>
                            <li>
                                <strong>Suggested Relations</strong> – Discovers missing related identifiers between resources using the ScholExplorer
                                API
                            </li>
                            <li>
                                <strong>Suggested ORCIDs</strong> – Finds ORCID identifiers for authors and contributors without one by searching the
                                ORCID API
                            </li>
                            <li>
                                <strong>Suggested ROR-IDs</strong> – Detects missing ROR identifiers for affiliations, institutions, and funders via
                                the ROR API v2. When you accept a creator-affiliation ROR suggestion, ERNIE can offer to apply the same ROR identifier
                                to further pending creator affiliations with exactly matching <code>creatorName</code> and <code>affiliation</code>{' '}
                                values.
                            </li>
                            <li>
                                <strong>Crossref Funder ROR Suggestions</strong> – Reviews funding references with legacy Crossref Funder IDs and
                                proposes safe ROR replacements from the local ROR FundRef index
                            </li>
                            <li>
                                <strong>Funding Award URI Enrichment</strong> - Proposes missing award URIs from Crossref Grants and CORDIS when award
                                number, funder and source evidence identify one award. Existing values are preserved. Review the current and proposed
                                URI and the source evidence before accepting. Decisions, previous values, reviewer and source evidence are retained
                                permanently. Accepted changes follow the existing DataCite synchronization workflow for registered resources. This
                                optional assistant must be enabled by an administrator.
                            </li>
                            <li>
                                <strong>Suggested Title Languages</strong> – Suggests missing language values for title records using title-text
                                detection
                            </li>
                            <li>
                                <strong>Suggested Description Languages</strong> – Suggests reliable German or English language values for
                                descriptions whose language is still unspecified
                            </li>
                            <li>
                                <strong>Date Type Suggestions</strong> - Discovers missing Created and Issued dates, identifies possible corrections
                                from Collected to Coverage, and flags definitively implausible date-type chronology. Year-only and year-month values
                                are compared conservatively, so overlaps with more precise dates do not create hints. ISO date-times with timezone
                                offsets are compared as absolute instants.
                            </li>
                            <li>
                                <strong>SPDX Rights Suggestions</strong> – Reviews imported rights statements and proposes SPDX-backed license
                                metadata before export
                            </li>
                            <li>
                                <strong>Size and Format Suggestions</strong> – Inspects configured primary and additional download URLs to propose
                                missing DataCite size and file-format metadata
                            </li>
                            <li>
                                <strong>Subject Metadata Enrichment</strong> - Completes DataCite Subject metadata from supported local vocabulary
                                caches while preserving imported subject text
                            </li>
                            <li>
                                <strong>Subject Hierarchy Correction</strong> - Reviews explicitly assigned broader subject terms and offers more
                                specific terminal concepts from the nine supported hierarchical vocabularies
                            </li>
                            <li>
                                <strong>Description Segmentation Suggestions</strong> - Reviews long legacy Abstract descriptions and proposes
                                curator-approved splits into DataCite Methods, Technical Information, Table of Contents, or Series Information
                                descriptions
                            </li>
                        </ul>

                        <h4>Workflow</h4>
                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Check for suggestions">
                                <p>
                                    Click &quot;Check all&quot; to scan all resources at once, or use the individual &quot;Check&quot; button on each
                                    card.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Review suggestions">
                                <p>
                                    Each suggestion shows the affected resource, the current value, and the proposed match with a confidence score.
                                    Title language suggestions also show the title text, current language, proposed language, confidence, and evidence
                                    summary so you can verify how the recommendation was created.
                                </p>
                                <p className="mt-2">
                                    Description language suggestions show the Description Type, a text preview, the proposed German or English
                                    language, and the detector confidence. Accepting fills only an empty language field. If the description text has
                                    changed since discovery, ERNIE rejects the stale suggestion; run the check again to review refreshed evidence.
                                </p>
                                <p className="mt-2">
                                    SPDX license suggestions show the current imported rights metadata beside the proposed SPDX metadata. Clicking
                                    Accept links only that rights statement to the shared SPDX catalog. Clicking Decline keeps the imported statement
                                    unchanged and dismisses the suggestion.
                                </p>
                                <p className="mt-2">
                                    Size and format suggestions use the landing page&apos;s configured primary download URL and Additional Download
                                    Links. ZIP files contribute both their container format and detected content formats. Complete totals are stored
                                    as exact bytes; ZIP totals are marked as uncompressed primary-data size. Data Description files are listed as
                                    excluded evidence and do not contribute size or format. Ambiguous multiple download locations do not produce a
                                    total-size suggestion, and differing existing byte sizes require explicit replacement.
                                </p>
                                <p className="mt-2">
                                    Crossref Funder ROR suggestions compare the current Crossref Funder ID with the proposed ROR identifier,
                                    provenance, confidence evidence, and conflict warnings. Accepting updates only the funding-reference identifier,
                                    identifier type, and scheme URI; funder names and award metadata are preserved.
                                </p>
                                <p className="mt-2">
                                    Suggested ROR-ID affiliation matches are exact. If a creator-affiliation suggestion has further pending matches
                                    with the same exported <code>creatorName</code>, <code>affiliation</code>, and proposed ROR identifier, ERNIE asks
                                    whether to accept those suggestions as well. Bulk acceptance updates only the affiliation identifier fields;
                                    creator name identifiers and affiliation labels stay unchanged.
                                </p>
                                <p className="mt-2">
                                    Subject Metadata Enrichment suggestions compare the stored Subject row with proposed DataCite fields such as
                                    subjectScheme, schemeURI, valueURI, classificationCode, breadcrumbPath, and lang. Accepting revalidates the match
                                    against the current local vocabulary cache, updates only the listed fields, and preserves the original subject
                                    text. Free Keyword transfer suggestions show a warning before they become controlled thesaurus keywords.
                                </p>
                                <p className="mt-2">
                                    Description Segmentation suggestions show the current Abstract beside the proposed remaining Abstract and every
                                    new Description segment. Accepting replaces only the reviewed source Abstract text and creates the listed Methods,
                                    Technical Information, Table of Contents, or Series Information descriptions; stale suggestions are rejected if
                                    the source Abstract changed after discovery.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Accept or decline">
                                <p>
                                    Accept to update the resource (and auto-sync to DataCite if a DOI is registered), or decline to permanently
                                    dismiss that suggestion. For title language suggestions, accepting updates the selected title's language field and
                                    removes the pending suggestion. Description language suggestions follow the same review workflow and never
                                    overwrite an existing language.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <h4>Subject Hierarchy Correction</h4>
                        <p>
                            Admins and Group Leaders can review broader subject tags using the Subject Hierarchy Correction assistant. Run its{' '}
                            <strong>Check</strong> or <strong>Check all</strong> to find resources with an explicitly assigned broader term whose
                            terminal descendants are not all assigned. If a vocabulary is reported as unavailable, update that vocabulary in{' '}
                            <strong>Data Editor Settings</strong> and run the check again.
                        </p>
                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Choose narrower terms">
                                <p>
                                    Expand branches to inspect the complete descendant tree. Only terminal concepts can be selected; already assigned
                                    terms are checked and cannot be removed here. Search helps locate terms, and concept links identify their source.
                                    <strong> Select all narrower terms</strong> selects the entire subtree even while search hides some terms. Choose
                                    only terms that accurately describe the resource.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Review the preview and confirm">
                                <p>
                                    The preview lists additions and shows whether the broader term will remain. Selecting every offered terminal term
                                    retains the broader term; selecting a subset removes the explicitly assigned broader term. This is an ERNIE
                                    curation rule. Accept saves the reviewed selection and synchronizes a registered DOI with DataCite; a failed
                                    remote synchronization offers a retry after the local changes are saved.
                                </p>
                                <p className="mt-2">
                                    In resource review, select the hierarchy suggestion explicitly: <strong>Select all compatible</strong> does not
                                    select it automatically. A batch can accept at most one hierarchy correction per resource and vocabulary. If
                                    relevant subjects or vocabulary terms change, refresh the suggestions and review the new selection before
                                    accepting.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Keep broader tagging with a reason">
                                <p>
                                    If the broader scope describes the resource correctly, click <strong>Decline</strong>, enter a nonblank reason of
                                    up to 255 characters, and confirm <strong>Keep with reason</strong>. The current subjects remain unchanged. The
                                    same case stays dismissed until relevant assignments or hierarchy terms change. In a mixed resource batch, this
                                    reason is recorded only for hierarchy suggestions. Navigation-group hints cannot be accepted; follow their link to
                                    review the resource in the editor.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
                            <p className="text-sm text-amber-900 dark:text-amber-100">
                                <strong>Title language review:</strong> Suggested Title Languages evaluate each title independently. Language values
                                are suggested only for titles whose language field is empty. Short, formula-like, acronym-heavy, or mixed-language
                                titles may be skipped when detection is unreliable. Existing title language values are left unchanged.
                            </p>
                        </div>
                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>DataCite XML export:</strong> Accepted title language suggestions are saved on the selected title and exported
                                to DataCite XML as an <code>xml:lang</code> attribute when supported.
                            </p>
                        </div>
                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Sidebar Badge:</strong> The Assistance entry in the sidebar shows the total number of pending suggestions
                                across all assistants.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'contact-persons',
                title: 'Contact Persons',
                icon: Users,
                minRole: 'curator',
                content: (
                    <>
                        <h3>Find Recorded Contact Details</h3>
                        <p>
                            Admins, Group Leaders, and Curators can open <strong>Tools → Contact Persons</strong>. The page groups contacts by valid
                            ORCID and shows their recorded name and email variants. Contacts without a valid ORCID remain separate by their stored
                            person identity. Search by name, ORCID, or email; matching groups retain all their variants.
                        </p>
                        <p>
                            Use the copy button beside an email address to copy it. Each Resources or IGSNs button opens the existing list with an
                            exact contact filter for that name and address. Remove the contact filter to return to the wider list, or combine it with
                            other filters. Counts refer to distinct records, including drafts and tombstones.
                        </p>
                        <p>
                            This overview shows current contact assignments, including contact authors and ContactPerson contributors. Removed
                            assignments and free-text archive contacts are not included. Contributor names reflect the stored person name; previously
                            unrecorded spellings cannot be recovered. An address being listed does not confirm that it is still in use.
                        </p>
                    </>
                ),
            },
            {
                id: 'assessment',
                title: 'Assessment',
                icon: ClipboardCheck,
                minRole: 'curator',
                content: (
                    <>
                        <h3>FAIR Assessment Dashboard</h3>
                        <p>
                            The <strong>Assessment</strong> page (<code>/assessment</code>) is available to Admins, Group Leaders, and Curators.
                            Admins and Group Leaders reach it in the <strong>Administration</strong> workspace; Curators reach it from the normal{' '}
                            <strong>Tools</strong> section. ERNIE stores the latest FAIR result per resource.
                        </p>

                        <p>
                            By default, F-UJI can render reachable landing pages in a headless browser to read metadata generated by JavaScript.
                            Manual IGSN checks are paused until a FAIR metric for physical samples is available. The IGSN card shows stored results.
                        </p>

                        <p>
                            The sidebar entry itself also shows a compact FAIR average summary in the format <strong>Resources / IGSNs</strong>, for
                            example <strong>6.9 / 3.2</strong>. The numbers reflect the latest completed assessments with a stored FAIR score in each
                            scope.
                        </p>

                        <h4>Filter Assessment Results</h4>
                        <p>
                            Use the <strong>DOI</strong> field to select one exact assessed resource. A bare DOI and a <code>doi.org</code> URL are
                            treated as the same value. The <strong>Community</strong> dropdown lists only communities represented by stored assessment
                            results. If both filters are active, a result must match both. The filters apply to the Resource and IGSN attention cards
                            and to their assessed, failed, skipped, and remaining summaries.
                        </p>
                        <p>
                            The DOI and Community filters can be combined with the Resource-only ranking options{' '}
                            <strong>Include resources with external landing pages</strong> and{' '}
                            <strong>Include resources with Draft or Review status</strong>. DOI and Community change the displayed results and
                            summaries; the two Include options change only the Resource attention ranking. Starting a check still assesses its full
                            selected scope, and the FAIR averages shown in the sidebar remain global.
                        </p>

                        <h4>What the Dashboard Shows</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Resources needing your attention</strong> – up to 10 of the lowest-scoring non-IGSN resources after the
                                selected filter is applied
                            </li>
                            <li>
                                <strong>IGSNs needing your attention</strong> – the 10 lowest-scoring Physical Object records
                            </li>
                            <li>
                                A <strong>FAIR opportunity</strong> letter showing the dimension with the largest potential percentage-point gain:
                                Findability, Accessibility, Interoperability, or Reusability
                            </li>
                            <li>
                                A yellow-to-red opportunity scale based on how many percentage points closing that dimension could add to the overall
                                FAIR score
                            </li>
                            <li>Scope summaries for assessed, failed, skipped, and not yet assessed records</li>
                        </ul>
                        <p>
                            The Resource and IGSN rankings are always displayed as separate cards, one below the other: Resources first and IGSNs
                            underneath.
                        </p>
                        <p>
                            Resources with an <strong>external landing page</strong> are excluded from the Resource ranking by default. Use{' '}
                            <strong>Include resources with external landing pages</strong> to include them again. ERNIE applies this filter before it
                            selects the 10 lowest scores, so the list is refilled with the next eligible Resources instead of becoming empty. The
                            filter does not change the IGSN ranking, scope summaries, or sidebar averages.
                        </p>
                        <p>
                            Resources with <strong>Draft</strong> or <strong>Review</strong> status are also excluded from the Resource ranking by
                            default because records still in those workflow stages may not yet satisfy the FAIR criteria. Use{' '}
                            <strong>Include resources with Draft or Review status</strong> to include them again. Like the external-landing-page
                            option, this filter is applied before the 10 lowest scores are selected and does not change the IGSN ranking, scope
                            summaries, or sidebar averages.
                        </p>

                        <h4>Improvement Guidance</h4>
                        <p>
                            Hover over the FAIR opportunity letter, or focus it with the keyboard, to see up to three verified actions with the
                            greatest scoring effect in that dimension. Admins see both Curator actions and ERNIE administrator actions, with each
                            action labelled accordingly. Group Leaders and Curators see only the up to three highest-ranked actions available to their
                            role, without a redundant actor label; administrator-only guidance is not sent to them. The guidance does not repeat
                            technical failure messages or suggest general metadata improvements that do not affect the assessed metric.
                        </p>
                        <p>
                            Digital Resources and physical-sample IGSNs use separate guidance. Dataset-oriented checks for downloads, file sizes, and
                            file formats can still contribute to an IGSN's remaining FAIR opportunity, but ERNIE explains that scope difference
                            instead of asking you to add digital-file metadata to a physical sample.
                        </p>
                        <p>
                            When a Resource has a verified Curator action, use <strong>Open in Data Editor</strong> to load that record directly.
                            Admins and Group Leaders also see <strong>Check Assistant</strong> when the Resource's DOI has pending Assistance
                            suggestions; the link opens Assistance with that exact DOI filter. Curators do not see this link because Assistance is
                            restricted to Admins and Group Leaders. These action links are not shown for IGSNs until a dedicated editor is available.
                        </p>
                        <p>
                            If tracked ERNIE record, landing-page, or IGSN state changed after the stored assessment, the letter keeps showing the
                            assessed raw opportunity while the tooltip asks you to run the assessment again before it derives new actions. A neutral
                            dash identifies either a zero-gap assessment or guidance that cannot be calculated from the stored details; its accessible
                            explanation states which case applies.
                        </p>
                        <p>
                            A DOI assessment before its landing page is published is marked <strong>Provisional</strong>. When an existing assessed
                            Resource landing page is published, ERNIE waits until the DOI resolver points to that page and automatically queues a
                            fresh F-UJI assessment. The row shows when that reassessment is pending or running and updates after it finishes. If the
                            automatic check fails, the previous score remains visible and the row marks the failure. Admins can expand
                            <strong> F-UJI details</strong> to inspect the resolved URL, F4 test status, reported software and metric versions, and
                            harvested metadata sources. A failed F4 check means F-UJI did not recognize searchable metadata; it does not by itself
                            prove that the published page lacks Schema.org JSON-LD.
                        </p>
                        <p>
                            Assessments from an older F-UJI version are marked as needing reassessment. After upgrading the service, an Admin or Group
                            Leader can use <strong>Check Resources</strong> to refresh previously published resources in a controlled run.
                        </p>

                        <h4>Workflow</h4>
                        {userRole === 'admin' || userRole === 'group_leader' ? (
                            <WorkflowSteps>
                                <WorkflowSteps.Step number={1} title="Start a check">
                                    <p>
                                        Use <strong>Check Resources</strong> or <strong>Check all</strong> to start a resource run. These actions are
                                        available only to Admins and Group Leaders. ERNIE prepares the list of resources in the background and
                                        excludes records with the Physical Object resource type (IGSNs).
                                    </p>
                                </WorkflowSteps.Step>
                                <WorkflowSteps.Step number={2} title="Monitor progress">
                                    <p>
                                        The page polls the persisted run and shows progress while each scope is running. Reloading the page,
                                        navigating away, or restarting a queue worker does not lose the run; returning to Assessment reconnects to the
                                        same progress automatically.
                                    </p>
                                </WorkflowSteps.Step>
                                <WorkflowSteps.Step number={3} title="Resume or cancel a paused run">
                                    <p>
                                        If an infrastructure error or changed FAIR assessment service configuration pauses a run, the error remains
                                        visible with the stored progress. Use <strong>Resume Resources</strong> to apply the current service settings
                                        and continue the same snapshot, or cancel the run to release its scope.
                                    </p>
                                </WorkflowSteps.Step>
                                <WorkflowSteps.Step number={4} title="Review the worst scores">
                                    <p>
                                        After completion, the page refreshes automatically and lists the weakest FAIR scores first so you can focus
                                        curation work where it has the biggest impact.
                                    </p>
                                </WorkflowSteps.Step>
                            </WorkflowSteps>
                        ) : (
                            <WorkflowSteps>
                                <WorkflowSteps.Step number={1} title="Review current results">
                                    <p>
                                        Curators have read-only access to the latest results. Ask an Admin or Group Leader to start a new FAIR check
                                        when the stored assessment needs to be refreshed.
                                    </p>
                                </WorkflowSteps.Step>
                                <WorkflowSteps.Step number={2} title="Focus the Resource ranking">
                                    <p>Keep external landing pages hidden or include them when they are relevant to your review.</p>
                                </WorkflowSteps.Step>
                                <WorkflowSteps.Step number={3} title="Apply Curator actions">
                                    <p>Use the role-appropriate improvement guidance to address the weakest FAIR scores first.</p>
                                </WorkflowSteps.Step>
                            </WorkflowSteps>
                        )}

                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
                            <p className="text-sm text-amber-900 dark:text-amber-100">
                                <strong>Important:</strong> A record is skipped when it has no DOI. Missing or draft local landing pages do not
                                prevent an assessment run. If the dashboard shows a temporary assessment-service warning, an Admin or Group Leader can
                                still start a check and the server will validate service availability again before queueing the job.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'api-documentation',
                title: 'API Documentation',
                icon: FileText,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>REST API</h3>
                        <p>ERNIE API 1.2 follows OpenAPI 3.2.1 and serves versioned endpoints under /api/v1/.</p>

                        <p>The published specification is linted and validated with Redocly during local quality checks and CI runs.</p>

                        <h4>Interactive Documentation</h4>
                        <p className="my-4">
                            <a
                                href="/api/v1/doc"
                                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                                <BookOpen className="size-4" />
                                View API Documentation
                            </a>
                        </p>

                        <h4>Independent Data Editor Settings</h4>
                        <p>
                            Admins and Group Leaders configure ERNIE, ELMO and ELMO-MSL independently under Data Editor Settings. Each editor has its
                            own selections for metadata types, dates, languages, contributor roles, thesauri and PID offerings. Licenses also have
                            separate Resource Type exclusions. Abstract remains enabled for every editor. ELMO-MSL starts with a one-time copy of the
                            ELMO selections; subsequent changes affect only the selected editor.
                        </p>
                        <p>
                            Use <code>/api/v1/resource-types/elmo</code> for ELMO and <code>/api/v1/resource-types/elmo-msl</code> for ELMO-MSL. Both
                            external editors authenticate with <code>X-API-Key</code> or <code>Authorization: Bearer</code>.
                        </p>

                        <h4>Controlled vocabularies in API 1.2</h4>
                        <p>
                            ELMO reads <code>/api/v1/elmo/vocabularies/visibility</code> and ELMO-MSL reads{' '}
                            <code>/api/v1/elmo-msl/vocabularies/visibility</code>. Each response maps the slugs of ten thesauri and three PID
                            registries to booleans. For example, read <code>visibility['gcmd-platforms']</code> for the old{' '}
                            <code>platforms.available</code> setting. A true value means the editor is configured to display the vocabulary.
                        </p>
                        <p>
                            Use the slug to fetch the full vocabulary, for example <code>/api/v1/vocabularies/data/gcmd-platforms</code>. Both editors
                            receive the complete hierarchy even when visibility is false. A missing snapshot returns HTTP 404 and an unreadable or
                            malformed snapshot returns HTTP 500. Swagger UI marks the 1.1 vocabulary endpoints as deprecated and lists their
                            replacements. Those endpoints serve their original responses during migration.
                        </p>

                        <h4>Key Endpoints</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <code>/api/v1/resource-types</code> – Resource type definitions
                            </li>
                            <li>
                                <code>/api/v1/licenses</code> – License information
                            </li>
                            <li>
                                <code>/api/v1/ror-affiliations</code> – ROR organization affiliations
                            </li>
                            <li>
                                <code>/api/v1/vocabularies/data/raid-projects</code> – RAiD research activity identifiers
                            </li>
                            <li>
                                <code>/api/v1/vocabularies/data/msl-laboratories</code> – Versioned Multi-Scale Laboratories vocabulary
                            </li>
                            <li>
                                <code>/api/v1/vocabularies/data/chronostrat-timescale</code> – ICS Chronostratigraphic Chart
                            </li>
                            <li>
                                <code>/api/v1/vocabularies/data/gemet</code> – GEMET environmental thesaurus
                            </li>
                            <li>
                                <code>/api/v1/vocabularies/data/cgi-simple-lithology</code> – CGI Simple Lithology vocabulary
                            </li>
                            <li>
                                <code>/api/v1/orcid/search</code> – ORCID researcher search
                            </li>
                        </ul>
                    </>
                ),
            },
        ],
        [userRole, permissions],
    );

    // ===========================================
    // TAB 2: Datasets (DOI Workflow) Sections
    // ===========================================
    const datasetsSections: DocSection[] = useMemo(
        () => [
            {
                id: 'editor-actions',
                title: 'Data Editor buttons',
                icon: Edit3,
                minRole: 'beginner',
                content: <DocsActionReference actions={editorActions} mode={dataCite.currentMode} />,
            },
            {
                id: 'resources-actions',
                title: 'Resources List actions',
                icon: Database,
                minRole: 'beginner',
                content: <DocsActionReference actions={resourceActions} mode={dataCite.currentMode} />,
            },
            {
                id: 'xml-upload',
                title: 'File Upload (XML / JSON)',
                icon: Upload,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Uploading DataCite Files</h3>
                        <p>
                            The Dashboard (<code>/dashboard</code>) features a unified import hub for file uploads. The dropzone now keeps you
                            informed with dedicated progress, success, and error states while keeping the result on the dashboard for review.
                        </p>

                        <h4>Supported Formats</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>DataCite XML v4.x</li>
                            <li>DataCite JSON (standard API format)</li>
                            <li>DataCite 4.7 JSON (XSD profile) and DataCite 4.7 JSON-LD (XSD profile), both with lossless XML conversion</li>
                            <li>
                                Historical ERNIE DataCite JSON-LD and JSON-LD saved in ELMO, each with a supported <code>@context</code>
                            </li>
                            <li>ELMO's legacy DataCite {LEGACY_ELMO_ENVELOPE_SCHEMA_VERSION} + ISO envelope format</li>
                        </ul>
                        <p>
                            JSON-LD uploads must use ERNIE&apos;s versioned profile, a compatible mirror configured by the administrator, or one of
                            the two legacy ERNIE contexts listed under <em>JSON-LD Export</em>. Unsupported profiles produce an upload error (HTTP
                            422) before a draft is created, and the error names the reason. Use DataCite JSON or XML for metadata in other formats. In
                            files with a legacy context, such as JSON-LD saved in ELMO, empty fields like a missing DOI are ignored as in the XML
                            upload.
                        </p>

                        <h4>Upload Process</h4>
                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Navigate to Dashboard">
                                <p>
                                    Go to <code>/dashboard</code> after logging in.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Upload File">
                                <p>
                                    Drag and drop your XML, JSON, or JSON-LD file or click the dropzone to select a file. The system routes files by
                                    extension (XML vs JSON) and then detects the JSON sub-format (standard JSON vs JSON-LD) based on the file content.
                                </p>
                                <p>
                                    During upload, the import hub shows a dedicated in-progress state. If something fails, ERNIE keeps the file name
                                    and the failure reason visible so you can retry immediately.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Review Upload Result">
                                <p>
                                    After successful upload, the dashboard shows a confirmation. Use <strong>Open in editor</strong> when you are
                                    ready to review the pre-populated metadata.
                                </p>
                                <p>
                                    If the file has no main title, the title stays empty and the import hub reports it as missing. XML files without a
                                    DataCite <code>resource</code> element are rejected.
                                </p>
                                <p>
                                    If the file contains identical location entries, ERNIE keeps one entry and shows how many duplicates were merged.
                                    Locations with different descriptions, time coverage, elevation, or location details remain separate. Review the
                                    retained locations in the editor before publishing.
                                </p>
                                <p>
                                    Related identifiers without a type are imported and marked as incomplete. Choose their type under{' '}
                                    <strong>Related Work</strong>. If a related identifier in an XML file cannot be imported, because the identifier
                                    is empty or the relation type is missing or unknown, the import hub lists the entry with the reason.
                                </p>
                                <p>
                                    Titles with more than 1,000 characters are shortened to fit into the draft. In that case, the import hub shows a
                                    warning with the original title.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <h4>Contact Roles after Import</h4>
                        <p>XML and JSON uploads preserve the authors and contact roles from the source metadata:</p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                Standalone contact persons remain in <strong>Contributors</strong> with the <strong>Contact Person</strong> role.
                            </li>
                            <li>
                                When a contact unambiguously matches an author, that author has the <strong>CP</strong> checkbox selected. Any
                                additional contributor roles remain in <strong>Contributors</strong>.
                            </li>
                            <li>
                                Ambiguous identities stay separate, including conflicting ORCIDs or incomplete names without an ORCID. For example, an
                                author and a contact both named only "Doe" remain separate after saving and reopening the editor. Review these entries
                                against the source metadata before publishing.
                            </li>
                        </ul>
                    </>
                ),
            },
            {
                id: 'curator-file-upload',
                title: 'Creating Resources from Metadata Files',
                icon: Upload,
                minRole: 'curator',
                content: (
                    <>
                        <h3>Upload from the Resources list</h3>
                        <p>
                            In <strong>Resources</strong>, choose the XML upload action to create a draft from a DataCite XML file. After the upload,
                            the new draft opens directly in the editor so you can check and complete its metadata.
                        </p>

                        <h3>Add metadata while creating a resource</h3>
                        <p>
                            When you open a new resource in the editor, expand <strong>Upload DataCite metadata</strong> and select an XML, JSON, or
                            JSON-LD file. The editor fills empty fields and adds distinct list entries, including inline citations, while preserving
                            values you already entered. An existing DOI stays in place. Review the merged fields and save the draft as usual; this
                            upload alone does not create a resource. The upload area is available only when creating a resource.
                        </p>
                    </>
                ),
            },
            {
                id: 'curation-workflow',
                title: 'Curation Workflow',
                icon: Edit3,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Complete Curation Process</h3>
                        <p>Follow these steps to curate research data metadata:</p>

                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Review Metadata">
                                <p>Check all pre-populated fields from the file upload for accuracy.</p>
                                <p>
                                    Use <kbd>Tab</kbd> to focus a text field or dropdown. Your screen reader can read the field label, any help text,
                                    and any visible validation messages. Check for feedback after you leave a text field or change a selection.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Validate Authors">
                                <p>Verify author information, add ORCID iDs, and confirm ROR affiliations.</p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Add Keywords">
                                <p>Add controlled keywords (GCMD, MSL, GEMET, Analytical Methods, EuroSciVoc) and free-form keywords as needed.</p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={4} title="Complete Coverage">
                                <p>Fill in spatial and temporal coverage using the interactive tools.</p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={5} title="Save or publish">
                                <p>For an unpublished record, choose one of these actions from the bottom-right editor action bar:</p>
                                <p className="mt-2">
                                    The action bar stays available at the bottom of the window while you move through the form. It has its own space,
                                    so it never covers fields or buttons, and the page scrolls a field above the bar when you reach it with the
                                    keyboard. In a very low window, the bar is at the end of the form instead.
                                </p>
                                <p className="mt-2">
                                    To keep these actions unobstructed, the Data Editor does not show the global footer with the ERNIE version,{' '}
                                    <strong>About</strong>, and <strong>Legal Notice</strong>, including while an existing Resource is loading or
                                    showing a loading error. Open <strong>Changelog</strong> from the sidebar instead.
                                </p>
                                <ul>
                                    <li>
                                        <strong>"Save Draft"</strong> – Save an incomplete dataset with just a Main Title. The editor stays open so
                                        you can keep working. The URL changes to <code>/editor?resourceId=...</code>; you can bookmark or share it to
                                        return to the same draft later. If an automatic save is in progress, Save Draft becomes available again after
                                        it finishes. Drafts are shown with an amber badge in the resource list and on the dashboard. While a resource
                                        is in Review, the button is called <strong>Save Changes</strong> and the resource stays in Review.
                                    </li>
                                    <li>
                                        <strong>"Validate"</strong> – Validate and save the complete dataset locally without contacting DataCite or
                                        leaving the editor. All mandatory fields (title, year, resource type, community, license, authors, abstract)
                                        must be filled. Language of Data is optional. The year must be between 1900 and next year. With Embargoed
                                        access, it can be as late as the year of the Available date.
                                    </li>
                                    <li>
                                        <strong>"Register"</strong> – Validate the complete dataset, ask for explicit confirmation, save it, and
                                        register or synchronize it with DataCite. If no landing page exists, its setup opens before registration
                                        continues.
                                    </li>
                                    <li>
                                        <strong>"Preview LP"</strong> – Preserve the record's workflow state while saving the current editor values,
                                        then open its landing-page preview. If no landing page exists, ERNIE opens the setup modal first.
                                    </li>
                                </ul>
                                <p className="mt-3">
                                    For a published record, <strong>Show LP</strong> opens the landing page. Choose{' '}
                                    <strong>Update DataCite metadata</strong> to validate your edits and check the assigned DOI at DataCite.
                                </p>
                                <ul>
                                    <li>
                                        If DataCite confirms that the DOI is registered or findable, confirm <strong>Update DataCite metadata</strong>{' '}
                                        to update its metadata without changing DOI visibility.
                                    </li>
                                    <li>
                                        If the DOI is missing at DataCite or in draft and publication is available, the dialog offers{' '}
                                        <strong>Publish DOI and landing page</strong>. Confirm that action to publish the assigned DOI.
                                    </li>
                                </ul>
                                <p>
                                    After confirmation, ERNIE saves your validated edits before the DataCite write. Choose <strong>Cancel</strong> to
                                    keep editing. Blocking validation issues appear in a clickable summary above the form.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <h4>Unsaved Changes and Automatic Drafts</h4>
                        <p>
                            After you enter a Main Title, the editor attempts to save changed draft metadata automatically about every minute. The
                            first successful automatic save adds <code>/editor?resourceId=...</code> to the URL, so reloading or bookmarking the page
                            opens that same draft. A successful <strong>Save Draft</strong>, <strong>Validate</strong>, or <strong>Preview LP</strong>{' '}
                            save also makes a newly created resource available at that URL.
                        </p>
                        <p>
                            If metadata or landing-page setup changes are still unsaved, the editor asks before you follow an ERNIE link or log out.
                            Closing the tab or reloading shows your browser&apos;s own leave-page warning. Imported metadata is also protected until
                            it has been saved. A successful save clears the warning for the values it saved; edits made while a save is running,
                            failed saves, and unfinished inputs remain protected. You can stay in the editor to finish or save your work. While
                            landing-page setup is saving, its fields are temporarily locked. If the save fails, your entries remain and you can edit
                            them again.
                        </p>

                        <h4>Data Embargo and Manual Release</h4>
                        <p>
                            Enter one complete future <strong>Available</strong> date. ERNIE automatically selects <strong>Embargoed access</strong>.
                            You can publish an internal metadata landing page and register its DOI before that date. Only the primary data stays under
                            embargo.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                Published metadata remains publicly accessible and harvestable. The <strong>Embargo</strong> badge opens the public
                                landing page.
                            </li>
                            <li>
                                The landing page shows the date below its heading and hides primary data downloads. Metadata downloads remain
                                available.
                            </li>
                            <li>
                                From the Available day in ERNIE&apos;s timezone, the Dashboard lists data ready for manual release and the publication
                                team receives one email per resource and date.
                            </li>
                            <li>
                                Review the resource and choose <strong>Release data</strong> in the Data Editor or Dashboard. This changes access to
                                Open; it does not publish drafts or override other download restrictions.
                            </li>
                            <li>
                                The date alone never releases data. If the DataCite access update is pending, use <strong>Release data</strong> again
                                in the editor to retry synchronization.
                            </li>
                        </ul>

                        <WorkflowSuccess>
                            Your curated dataset is now saved and available under <code>/resources</code> for further processing.
                        </WorkflowSuccess>
                    </>
                ),
            },
            {
                id: 'formats-sizes',
                title: 'Format & Size',
                icon: FileText,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Editing Resource Formats and Sizes</h3>
                        <p>
                            In the Data Editor (<code>/editor</code>), open <strong>Format &amp; Size</strong> to describe the resource&apos;s file
                            formats and digital sizes. This optional section is available to Curators, Group Leaders and Admins, and to Beginners in
                            the training workflow. You can save these values before creating a landing page or adding a download URL. Formats and
                            sizes are independent lists; a format does not need a matching size entry.
                        </p>
                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Choose formats">
                                <p>
                                    Choose <strong>Add format</strong> and search by a familiar name such as <strong>CSV</strong> or by its MIME type,
                                    such as <code>text/csv</code>. The dropdown includes all registered IANA MIME types, with the most frequently used
                                    formats across ERNIE Resources first. Each option shows a readable name and its MIME type; ERNIE saves the MIME
                                    type. Add another row for each distinct format, or remove a row you no longer need.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Enter sizes and units">
                                <p>
                                    Choose <strong>Add size</strong>, enter a positive number in <strong>Size</strong>, and select its{' '}
                                    <strong>Unit</strong>. Decimal commas and points are accepted, for example <strong>1,5 GiB</strong> or{' '}
                                    <strong>1.5 GiB</strong>. Units include B, kB, MB, GB, TB and PB, plus the binary units KiB, MiB, GiB, TiB and
                                    PiB. Decimal and binary units have different meanings; choose the unit reported for your data. Add or remove
                                    digital size rows as needed.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Save and review">
                                <p>
                                    For an unpublished resource, use <strong>Save Draft</strong> to keep your changes while continuing curation. For a
                                    published resource, use <strong>Update Metadata</strong> and review the confirmation. Reopen the same resource to
                                    review its saved formats and sizes. If another editor or the assistance workflow changed these values, reload the
                                    resource and review the changes before saving again.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>
                        <h4>Legacy and Imported Values</h4>
                        <p>
                            Existing formats outside the IANA catalog remain visible and can be kept, removed, or replaced with a registered MIME
                            type. XML, JSON and JSON-LD uploads preserve their original formats and size descriptions. The regular format dropdown
                            accepts registered MIME types for new entries; keeping an imported legacy value does not make it a new dropdown option.
                        </p>
                        <p>
                            Values already stored by the Format and Size Suggestion Assistant appear here too. Meaning labels such as{' '}
                            <strong>Uncompressed Primary Data Size</strong> stay attached when you edit a digital size&apos;s number or unit. Physical
                            measurements and unstructured imported sizes remain visible as read-only values and are preserved when saving.
                        </p>
                        <h4>Landing-Page Setup</h4>
                        <p>
                            The <strong>Set up landing page</strong> dialog configures URLs, button labels and layout. Edit resource formats and sizes
                            in <strong>Format &amp; Size</strong> in the Data Editor. Existing download-file assignments are retained. A resource
                            size, including an archive&apos;s uncompressed contents, is not automatically assigned as a download file&apos;s size.
                        </p>
                    </>
                ),
            },
            {
                id: 'resource-types',
                title: 'Resource Types',
                icon: Layers,
                minRole: 'beginner',
                showIf: (settings) => settings.features.hasActiveResourceTypes,
                content: (
                    <>
                        <h3>Selecting Resource Types</h3>
                        <p>Each dataset must be assigned a resource type from the DataCite controlled vocabulary:</p>

                        <h4>Common Resource Types</h4>
                        <div className="mt-2 space-y-2">
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">Dataset</h5>
                                <p className="text-sm text-muted-foreground">
                                    Data encoded in a defined structure. Use for tabular data, measurements, or processed results.
                                </p>
                            </div>
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">Collection</h5>
                                <p className="text-sm text-muted-foreground">
                                    Aggregation of resources. Use when grouping multiple related datasets.
                                </p>
                            </div>
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">Software</h5>
                                <p className="text-sm text-muted-foreground">
                                    Computer program or code. Use for research software, scripts, or algorithms.
                                </p>
                            </div>
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">PhysicalObject</h5>
                                <p className="text-sm text-muted-foreground">
                                    Physical samples like rock cores or specimens. Typically used with IGSN identifiers.
                                </p>
                            </div>
                        </div>

                        {permissions.accessEditorSettings && (
                            <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                                <p className="text-sm text-blue-900 dark:text-blue-100">
                                    <strong>Tip:</strong> Administrators can configure which resource types are available in Data Editor Settings.
                                </p>
                            </div>
                        )}
                    </>
                ),
            },
            {
                id: 'communities',
                title: 'Communities',
                icon: Database,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Assigning Communities</h3>
                        <p>
                            When saving a validated (non-draft) resource, exactly one community must be selected. A community groups records from a
                            project, network, service or institution. Drafts can be saved without a community assignment, but can have at most one.
                        </p>

                        <h4>How to Select a Community</h4>
                        <p>
                            In the <strong>Resource Information</strong> section of the Data Editor, click the &quot;Select a community...&quot;
                            button next to Resource Type. A searchable dropdown appears where you can:
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Search for a community by typing in the search field</li>
                            <li>Select one community from the result list</li>
                            <li>Change the assignment by selecting a different community</li>
                        </ul>

                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
                            <p className="text-sm text-amber-900 dark:text-amber-100">
                                <strong>Required:</strong> Exactly one community must be selected before saving a validated resource. Drafts can be
                                saved without a community assignment.
                            </p>
                        </div>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Note:</strong> Communities are for internal categorization only and are not included in DataCite metadata
                                exports.
                                {permissions.accessEditorSettings &&
                                    ' Administrators and Group Leaders can manage the list of available communities in Data Editor Settings.'}
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'titles',
                title: 'Titles',
                icon: Type,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Titles</h3>
                        <p>
                            Titles are edited in the <strong>Resource Information</strong> section of the Data Editor. Every resource requires at
                            least one title. Additional titles can be added as needed.
                        </p>
                        <p>
                            A title can have up to 255 characters. Longer titles from imported files are kept, and the Data Editor asks you to shorten
                            them before you can save.
                        </p>

                        <h4>Title Types</h4>
                        <div className="mt-2 space-y-2">
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">Main Title</h5>
                                <p className="text-sm text-muted-foreground">The primary title of the resource (required).</p>
                            </div>
                            {editorSettings.features.hasActiveTitleTypes && (
                                <>
                                    <div className="rounded-lg border bg-card p-3">
                                        <h5 className="text-sm font-semibold">Alternative Title</h5>
                                        <p className="text-sm text-muted-foreground">Another name by which the resource is known.</p>
                                    </div>
                                    <div className="rounded-lg border bg-card p-3">
                                        <h5 className="text-sm font-semibold">Subtitle</h5>
                                        <p className="text-sm text-muted-foreground">Secondary or explanatory title.</p>
                                    </div>
                                    <div className="rounded-lg border bg-card p-3">
                                        <h5 className="text-sm font-semibold">Translated Title</h5>
                                        <p className="text-sm text-muted-foreground">Title in another language.</p>
                                    </div>
                                </>
                            )}
                        </div>
                    </>
                ),
            },
            {
                id: 'licenses',
                title: 'Licenses',
                icon: FileText,
                minRole: 'beginner',
                showIf: (settings) => settings.features.hasActiveLicenses,
                content: (
                    <>
                        <h3>Assigning Licenses</h3>
                        <p>Select appropriate licenses for your dataset from the SPDX license list.</p>

                        <h4>Selecting a License</h4>
                        <p>
                            The license dropdown shows all active licenses. Open it and use the search field to filter licenses by name or SPDX
                            identifier, then select the matching result. Common choices for research data include:
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>CC-BY-4.0:</strong> Attribution required, commercial use allowed
                            </li>
                            <li>
                                <strong>CC-BY-SA-4.0:</strong> Attribution + ShareAlike
                            </li>
                            <li>
                                <strong>CC0-1.0:</strong> Public domain dedication
                            </li>
                        </ul>

                        <p className="mt-4 text-sm text-muted-foreground">You can assign multiple licenses to a resource.</p>
                    </>
                ),
            },
            {
                id: 'authors-contributors',
                title: 'Authors & Contributors',
                icon: Users,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Managing Authors & Contributors</h3>

                        <h4>Moving Contributors to Authors</h4>
                        <p>
                            Select <strong>Make Author</strong> next to the trash icon on a contributor card. The dialog lists the roles that will be
                            discarded. Choose <strong>Yes</strong> to move the entry. Choose <strong>No</strong>, press <kbd>Escape</kbd>, or close
                            the dialog to cancel.
                        </p>
                        <p>
                            For a person with the <strong>Contact Person</strong> role, the new author card has its contact checkbox selected and
                            keeps the email address and website. All assigned roles are discarded when you move an institution.
                        </p>
                        <p>
                            Each confirmed move adds a separate card at the end of <strong>Authors</strong>, even if the person or institution is
                            already listed there. The change is stored when you save the resource or when the draft autosaves.
                        </p>

                        <h4>Removing Contributors</h4>
                        <p>
                            Contributors are optional. Use the trash icon on each contributor card to remove a person or institution, including the
                            last contributor. You can save the resource with no contributors. After a successful save, the section remains empty when
                            you reopen the resource.
                        </p>
                        <p>
                            To add contributors again, select <strong>Add First Contributor</strong> or <strong>Import CSV</strong> in the empty
                            section.
                        </p>

                        <h4>ORCID Integration</h4>
                        <p>
                            In the ORCID field for an author or contributor, select the magnifying glass labeled <strong>Search for ORCID</strong>.
                            Enter at least two characters, then press <kbd>Enter</kbd> in the search field or select <strong>Search</strong>.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                Search by a single name such as <code>Ehrmann</code>, or enter the full name as <code>Holger Ehrmann</code> or{' '}
                                <code>Ehrmann, Holger</code>.
                            </li>
                            <li>
                                To narrow the search by public affiliation, enter the institution after a second comma, as in{' '}
                                <code>Ehrmann, Holger, GFZ</code>.
                            </li>
                        </ul>
                        <p>
                            The profile link beside each result opens ORCID.org in a new tab. To use a result for the current person, click the result
                            or move to it with the arrow keys and press <kbd>Enter</kbd>. ERNIE fills empty name fields from the selected profile and
                            offers differing names and new affiliations for review. You can also enter a known ORCID iD directly in the ORCID field
                            for validation.
                        </p>

                        <h4>ROR Affiliations</h4>
                        <p>Institution affiliations use the Research Organization Registry (ROR):</p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Search author and contributor affiliations by name, ROR ID, ROR URL, or Name (ROR ID).</li>
                            <li>Confirm the matching local ROR record by clicking the suggestion or selecting it with the keyboard.</li>
                            <li>
                                Names supplied together with an ID are preserved, including department and location details. The directory name is
                                shown for comparison.
                            </li>
                            <li>
                                Unknown IDs must be corrected, discarded, or explicitly replaced with a name without a ROR ID. No external ROR lookup
                                is performed.
                            </li>
                            <li>
                                ROR IDs, ORCID iDs and ISNIs end in check digits. ERNIE shows a warning for a mistyped ID; <strong>Save Draft</strong>{' '}
                                keeps it, <strong>Validate</strong> rejects it.
                            </li>
                            <li>
                                Finish pending institution and funder inputs before saving, previewing or registering metadata. Autosave pauses until
                                the input is resolved.
                            </li>
                            <li>Multiple affiliations per author supported</li>
                        </ul>

                        <h4>Drag & Drop Reordering</h4>
                        <p>Reorder authors and contributors by dragging them to the desired position.</p>

                        <h4>Contact Persons</h4>
                        <p>
                            Authors can be marked as contact persons with the CP checkbox. When imported metadata contains the same person as both an
                            author and a Contact Person contributor, the editor shows one author entry for editing while ERNIE keeps the separate
                            creator and Contact Person contributor records required for DataCite export.
                        </p>
                    </>
                ),
            },
            {
                id: 'descriptions',
                title: 'Descriptions',
                icon: FileText,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Descriptions</h3>
                        <p>Provide detailed information about your dataset with different description types:</p>

                        <h4>Managing Description Types and Language Versions</h4>
                        <p>
                            Descriptions are grouped by Description Type. Each group can contain several language versions, including imported
                            duplicate or unspecified-language entries. On landing pages, all versions appear in order under their description heading
                            without a language badge.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                Select <strong>Add Description Type</strong> to create an Abstract, Methods, Technical Info, or another enabled group.
                            </li>
                            <li>
                                Within a group, select <strong>Add language version</strong> and choose any language available in the editor
                                vocabulary. Use the language tabs to switch between versions.
                            </li>
                            <li>
                                Change the language selector for the active version, or keep <strong>No language specified</strong> when it is unknown
                                or not applicable. Valid imported BCP 47 tags remain visible even if they are not in the current vocabulary.
                            </li>
                            <li>Tabs containing validation errors display a red error indicator so inactive invalid versions remain discoverable.</li>
                            <li>
                                Use <strong>Remove version</strong> to delete only the active language version.
                            </li>
                        </ul>
                        <p className="mt-4 text-sm text-muted-foreground">
                            Every resource must contain at least one non-empty Abstract with a maximum of 17,500 characters.
                        </p>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Landing Page Formatting:</strong> Description fields support a limited HTML subset for landing-page display
                                only: <code>&lt;p&gt;</code>, <code>&lt;br&gt;</code>, <code>&lt;strong&gt;</code>, <code>&lt;em&gt;</code>,{' '}
                                <code>&lt;ul&gt;</code>, <code>&lt;ol&gt;</code>, <code>&lt;li&gt;</code>, <code>&lt;a&gt;</code>,{' '}
                                <code>&lt;sub&gt;</code>, <code>&lt;sup&gt;</code>, and <code>&lt;code&gt;</code>. ERNIE stores and shows this
                                formatting on landing pages, but all exports and DataCite submissions remain plain text.
                            </p>
                        </div>

                        <h4>Description Types</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Abstract:</strong> Brief summary of the resource content
                            </li>
                            <li>
                                <strong>Methods:</strong> Methodology used to create or collect the data
                            </li>
                            <li>
                                <strong>Technical Info:</strong> Technical details about data format, structure, or processing
                            </li>
                            <li>
                                <strong>Series Information:</strong> Information about the series to which the resource belongs
                            </li>
                            <li>
                                <strong>Table of Contents:</strong> Structure overview for complex datasets
                            </li>
                            <li>
                                <strong>Other:</strong> Any additional descriptive information
                            </li>
                        </ul>
                    </>
                ),
            },
            {
                id: 'controlled-keywords',
                title: 'Controlled Keywords',
                icon: Tags,
                minRole: 'beginner',
                showIf: (settings) =>
                    settings.features.hasActiveGcmd ||
                    settings.features.hasActiveMsl ||
                    settings.features.hasActiveChronostrat ||
                    settings.features.hasActiveGemet ||
                    settings.features.hasActiveAnalyticalMethods ||
                    settings.features.hasActiveEuroSciVoc ||
                    settings.features.hasActiveSimpleLithology,
                content: (
                    <>
                        <h3>Controlled Vocabularies</h3>
                        <p>ERNIE supports multiple controlled vocabulary systems for standardized keywords:</p>
                        <p>
                            The vocabulary tab row adapts to the available editor width. On smaller screens, inactive vocabularies use distinct icons
                            instead of their full names, while the active vocabulary remains named beside its icon. On very narrow screens, the active
                            vocabulary name appears directly below the icon row. Hover over an icon to see its full name, or use the arrow keys to
                            move between tabs. A green dot marks vocabularies that contain selected keywords.
                        </p>
                        <p>
                            If an active vocabulary has not been downloaded yet, its tab says so. An Admin or Group Leader can then download it under{' '}
                            <strong>Thesauri</strong> in the Data Editor Settings.
                        </p>

                        {editorSettings.features.hasActiveGcmd && (
                            <>
                                <h4>NASA GCMD Keywords</h4>
                                <p>Global Change Master Directory vocabularies:</p>
                                <ul className="list-inside list-disc space-y-1">
                                    {editorSettings.thesauri.scienceKeywords && <li>Science Keywords – Categorize research topics</li>}
                                    {editorSettings.thesauri.platforms && <li>Platforms – Data collection platforms</li>}
                                    {editorSettings.thesauri.instruments && <li>Instruments – Measurement instruments</li>}
                                </ul>
                            </>
                        )}

                        {editorSettings.features.hasActiveMsl && (
                            <>
                                <h4>MSL Keywords</h4>
                                <p>Materials Science and Engineering vocabulary from TIB for specialized research domains.</p>
                            </>
                        )}

                        {editorSettings.features.hasActiveChronostrat && (
                            <>
                                <h4>ICS Chronostratigraphy</h4>
                                <p>
                                    The International Chronostratigraphic Chart provides standardized geologic time intervals organized in five
                                    hierarchy levels: Eon, Era, Period, Epoch, and Age. Sourced from the ARDC Linked Data API (GeoSciML Geologic Time
                                    Scale 2020).
                                </p>
                            </>
                        )}

                        {editorSettings.features.hasActiveGemet && (
                            <>
                                <h4>GEMET Keywords</h4>
                                <p>
                                    The GEneral Multilingual Environmental Thesaurus (GEMET) provides standardized environmental terminology. Concepts
                                    are organized in a three-level hierarchy: Super Groups, Groups, and Concepts (~5,500 terms). Sourced from the
                                    European Environment Information and Observation Network (EIONET).
                                </p>
                            </>
                        )}

                        {editorSettings.features.hasActiveAnalyticalMethods && (
                            <>
                                <h4>Analytical Methods</h4>
                                <p>
                                    The Analytical Methods for Geochemistry and Cosmochemistry vocabulary provides standardized terms for analytical
                                    techniques used in geochemical and cosmochemical research (e.g. mass spectrometry, X-ray diffraction). Concepts
                                    include optional notation codes. Sourced from the ARDC Linked Data API (EarthChem/GEOROC). The vocabulary version
                                    is configurable by administrators and group leaders.
                                </p>
                            </>
                        )}

                        {editorSettings.features.hasActiveEuroSciVoc && (
                            <>
                                <h4>European Science Vocabulary (EuroSciVoc)</h4>
                                <p>
                                    The European Science Vocabulary (EuroSciVoc) is a taxonomy of fields of science published by the Publications
                                    Office of the European Union. It is based on the OECD&apos;s 2015 Frascati Manual taxonomy and extended with
                                    categories extracted from CORDIS content. The vocabulary covers six top-level domains: Natural Sciences,
                                    Engineering and Technology, Medical and Health Sciences, Agricultural Sciences, Social Sciences, and Humanities.
                                    Keywords are mapped to DataCite with subjectScheme &quot;European Science Vocabulary (EuroSciVoc)&quot;.
                                </p>
                            </>
                        )}

                        {editorSettings.features.hasActiveSimpleLithology && (
                            <>
                                <h4>CGI Simple Lithology</h4>
                                <p>
                                    The official CGI Simple Lithology vocabulary provides stable identifiers and hierarchical paths for rock,
                                    sediment, and other geologic material terms. ERNIE preserves all valid paths for concepts with multiple parents.
                                </p>
                            </>
                        )}

                        <h4>Free Keywords</h4>
                        <p>In addition to controlled vocabularies, you can add free-form keywords for flexible tagging.</p>
                        <p>
                            When the exact keyword <code>EPOS</code> or <code>Multi-Scale Laboratories</code> is present, or a controlled MSL keyword
                            is selected, the optional <strong>Originating Multi-Scale Laboratories</strong> selector becomes available if its
                            vocabulary is enabled. Laboratories can be searched by identifier, name, affiliation, scientific domain, and country.
                        </p>
                    </>
                ),
            },
            {
                id: 'spatial-coverage',
                title: 'Spatial Coverage',
                icon: MapPin,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Geographic Coverage</h3>
                        <p>Define the spatial extent of your dataset using the interactive map:</p>

                        <h4>Google Maps Integration</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Point:</strong> Click on the map to set a single location
                            </li>
                            <li>
                                <strong>Bounding Box:</strong> Draw a rectangle to define an area
                            </li>
                            <li>
                                <strong>Polygon:</strong> Draw custom shapes for complex regions
                            </li>
                            <li>
                                <strong>Line:</strong> Draw a polyline (e.g. transects, routes, profiles) by clicking successive points on the map.
                                Requires at least 2 points. For DataCite export, lines are automatically converted to thin polygons.
                            </li>
                        </ul>

                        <h4>Manual Entry</h4>
                        <p>You can also enter coordinates manually:</p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Latitude/Longitude in decimal degrees, with up to eight decimal places</li>
                            <li>
                                North/South/East/West bounds for bounding boxes. <strong>Validate</strong> rejects a minimum latitude that is greater
                                than the maximum latitude.
                            </li>
                        </ul>

                        <p>
                            Incomplete coordinates in stored polygons and lines appear as blank editable fields. Only valid points are drawn on the
                            map. Correct or remove incomplete rows before saving; ERNIE keeps the stored geometry until a valid change is saved.
                        </p>
                        <p>When saving merges identical locations, the remaining locations keep the order shown in the editor.</p>

                        <h4>CSV Import for Polygons and Lines</h4>
                        <p>
                            For polygons or lines with many coordinate pairs, you can import coordinates from a CSV file instead of entering them
                            manually:
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                Click the <strong>CSV Import</strong> button next to &quot;Add Point&quot; in a polygon or line entry
                            </li>
                            <li>
                                Upload a CSV file with <code>latitude,longitude</code> or <code>lon,lat</code> column headers
                            </li>
                            <li>Both column orders are auto-detected from the header row</li>
                            <li>Coordinates are validated (latitude: -90 to +90, longitude: -180 to +180)</li>
                            <li>Up to 10,000 coordinate pairs per upload</li>
                            <li>
                                When existing points are present, choose to <strong>replace</strong> or <strong>append</strong>
                            </li>
                            <li>Download an example CSV template from within the import dialog</li>
                        </ul>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Tip:</strong> Use the search box to quickly navigate to a location by name.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'temporal-coverage',
                title: 'Temporal Coverage',
                icon: Calendar,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Time Period of Data</h3>
                        <p>Specify when the data was collected or the time period it represents:</p>

                        <h4>Date Types</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Created:</strong> When the dataset was created
                            </li>
                            <li>
                                <strong>Collected:</strong> When data collection occurred (supports date ranges)
                            </li>
                            <li>
                                <strong>Valid:</strong> Time period for which the data is valid
                            </li>
                            <li>
                                <strong>Other:</strong> Other dates or periods relevant to the dataset
                            </li>
                            <li>
                                <strong>Available:</strong> When the data becomes publicly available; DataCite uses this date as the embargo end date.
                            </li>
                            <li>
                                <strong>Submitted:</strong> When the resource was submitted
                            </li>
                        </ul>

                        <h4>Entering Dates in the Editor</h4>
                        <p>
                            The <strong>Date Type</strong> dropdown lists the most frequently used types first, based on all date entries across ERNIE
                            resources except those with the PhysicalObject resource type. Multiple entries of the same type in one resource each count
                            separately. Types with equal usage, including unused types, appear alphabetically. Changes in usage can take up to seven
                            days to affect the order.
                        </p>
                        <p>
                            Use <strong>Add Date</strong> below the list to add a row. The new row selects the most frequently used type available in
                            the dropdown. You can choose a different type before saving. Existing and imported date type selections are preserved when
                            the order changes. Use the minus button (<strong>Remove date</strong>) to remove any editable row, including the first or
                            only row.
                        </p>
                        <p>
                            <strong>Submitted</strong> records the original submission date, including dates provided by ELMO or DataCite XML imports.
                            Each resource can have at most one Submitted entry. When an import provides several, only the first valid entry is stored.
                            If Submitted is missing, you can add it once. After saving, its date, time, timezone, and type are fixed, and the entry
                            cannot be removed. Submitted is then unavailable for additional rows. Other editable date types can still be changed after
                            saving.
                        </p>
                        <p>
                            The <strong>Dates</strong> section accepts years from <code>0001</code> through <code>9999</code>. Type a year (
                            <code>YYYY</code>), year and month (<code>YYYY-MM</code>), or full date (<code>YYYY-MM-DD</code>) directly into the date
                            field. Year-only and year-month values remain editable without adding a day. With a German browser language, you can also
                            type a full date as <code>DD.MM.YYYY</code>. ERNIE then shows and saves it as <code>YYYY-MM-DD</code>.
                        </p>
                        <p>
                            Use the calendar button to choose a day. Select the month from its dropdown and enter the year directly in the{' '}
                            <strong>Year</strong> input. Press Enter or leave the Year input to navigate to that year. Navigating between months or
                            years keeps the existing date and its precision until you select a day. The calendar follows the future-date rules of the
                            selected Date Type.
                        </p>
                        <p>
                            For Created, Collected, Valid, or Other dates, select <strong>Period</strong> and enter the start and end dates in
                            separate fields; do not type a slash-delimited range into one field. Time and timezone apply only to full dates and are
                            cleared when you change that date to a year or year-month. Invalid date values show a field error and must be corrected
                            before saving.
                        </p>

                        <h4>Historical and Future Dates</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Collected, Valid, and Other:</strong> Historical dates and future dates through year 9999 are allowed,
                                including single dates and both the start and end of a period. This supports historical observations and future model
                                projections. These future dates do not automatically change the access level.
                            </li>
                            <li>
                                <strong>Created, Copyrighted, Submitted, and Withdrawn:</strong> Dates must be in the past or present. For a Created
                                period, this applies to both endpoints. Their calendars stop at today.
                            </li>
                            <li>
                                <strong>Available:</strong> Future dates require <strong>Embargoed</strong> access. Entering or selecting a future
                                full calendar date selects that access level automatically. Before you <strong>Validate</strong> an embargoed record,
                                provide exactly one Available date in <code>YYYY-MM-DD</code> format, without an end date or time. Drafts can retain
                                incomplete embargo information.
                            </li>
                        </ul>
                    </>
                ),
            },
            {
                id: 'related-identifiers',
                title: 'Related Identifiers',
                icon: Link2,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Linking Related Resources</h3>
                        <p>Connect your dataset to related publications, datasets, and other resources.</p>

                        <h4>Starting with an Empty Related Work List</h4>
                        <p>
                            When the <strong>Related Work</strong> section has no entries, the Data Editor presents two actions instead of an empty
                            form. Choose <strong>Add Related Work</strong> to create an editable card, or choose <strong>Import CSV</strong> to start
                            a bulk import immediately. The Citation Label is the first field in each card. It shows two lines. Scroll inside the field
                            to read a longer citation, or drag its resize handle to make more lines visible.
                        </p>
                        <p>
                            Card values remain available when you collapse and reopen the section. Only one card without an identifier can exist at a
                            time, so <strong>Add Related Work</strong> remains disabled until you enter an identifier or remove the empty card. An
                            empty card is not saved and therefore disappears when the editor page is reloaded. Removing the final card returns the
                            section to the same empty state.
                        </p>

                        <h4>Adding Related Identifiers</h4>
                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Add a Card and Enter the Identifier">
                                <p>
                                    Choose <strong>Add Related Work</strong>, then paste a DOI, URL, Handle, IGSN, URN, SWHID, or another supported
                                    identifier into the new card. ERNIE auto-detects the type and still lets you override it manually when needed.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Leave the Identifier Field">
                                <p>
                                    Use the link icon beside a DOI, URL, Handle or valid SWHID to open its destination in a new tab. When you leave
                                    the identifier field, ERNIE normalizes DOI input and tries to fill an empty Citation Label for DOI and URL
                                    identifiers. You can continue editing while the lookup runs.
                                </p>
                                <p>
                                    <strong>Validate</strong> rejects entries of type DOI that are not a DOI, for example from a CSV import. Correct
                                    the identifier or choose another type.
                                </p>
                                <p>
                                    Software Heritage identifiers (SWHIDs) and supported archive URLs are also detected and normalized when you leave
                                    the field. Qualifiers such as origin, path and line ranges are preserved. Invalid SWHIDs show a specific error and
                                    block <strong>Validate</strong>. You can still use <strong>Save Draft</strong>. ERNIE checks the SWHID format
                                    locally. Open the link to check object availability in the Software Heritage archive.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Pick the Relation Type">
                                <p>
                                    The relation menu keeps the most frequently used DataCite relation types in a dedicated <em>Most used</em> block,
                                    with the full schema available below it.
                                </p>
                                <p>
                                    Use <code>IsIdenticalTo</code> for the SWHID of the exact archived software version described by your resource.
                                    Use <code>IsVariantFormOf</code> for its repository URL. Only valid SWHIDs marked <code>IsIdenticalTo</code>
                                    become additional Schema.org identifiers alongside the resource DOI.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={4} title="Refine Citation Labels">
                                <p>
                                    Adjust the identifier, relation type, and Citation Label directly in the card. Cards stay in place while you edit
                                    them, including when ERNIE fills an empty label automatically.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <h4>Imported Entries without a Type</h4>
                        <p>
                            XML files, for example from ELMO, can contain related identifiers without a type or with a type ERNIE does not know. These
                            entries are imported and marked with <em>Incomplete: type missing</em>. Choose the type in the card. Until then, the
                            resource stays a draft, <strong>Validate</strong> and DOI registration are blocked, and the entry is left out of exports
                            and the landing page.
                        </p>

                        <h4>Check Digits</h4>
                        <p>
                            ISBN, ISSN (including e-ISSN and ISSN-L), EAN-13 and UPC identifiers carry a check digit. ERNIE checks it when you leave
                            the identifier field and after a CSV import, and shows a warning on the card when the digit is wrong. Prefixes such as{' '}
                            <code>ISBN</code>, <code>urn:isbn:</code> or an ISSN Portal URL are accepted. Values ERNIE cannot read, such as{' '}
                            <code>9780306406157 (pbk.)</code>, are not checked and do not block saving.
                        </p>
                        <p>
                            <strong>Save Draft</strong> keeps an identifier with a wrong check digit, so you can correct it later.{' '}
                            <strong>Validate</strong> rejects it and names the card in the error list. Typical causes are a mistyped or swapped digit
                            and an ISBN-10 check digit kept after adding the 978 prefix.
                        </p>

                        <h4>Alphabetical Display</h4>
                        <p>
                            Opening a saved resource displays Related Works alphabetically by their saved Citation Labels, across all relation types.
                            Entries without a label appear first. Capitalization and accents are treated equally, and numbers sort naturally, such as
                            Work 2 before Work 10. Equal labels keep their stored order. This display does not change the stored order used by landing
                            pages and exports.
                        </p>
                        <p>
                            New cards and CSV imports stay in the order added until you reopen the editor. Saving, autosave, or collapsing the section
                            does not rearrange the cards. Full XML and JSON uploads create a saved draft, so their Related Works already appear sorted
                            when you first open that draft.
                        </p>

                        <h4>CSV Bulk Import</h4>
                        <p>
                            Start the importer with <strong>Import CSV</strong> in the empty state or <strong>Import from CSV</strong> beside the
                            related-work cards. Drop a CSV file onto the upload area or select one from your device. The required columns are{' '}
                            <code>identifier</code> and <code>relation_type</code>; <code>identifier_type</code> is optional and is auto-detected when
                            omitted. Add <code>label</code> as the final column to import a citation label for any identifier type. Download a working
                            template with <strong>Download Example</strong>.
                        </p>
                        <p>
                            In Excel, save the worksheet as CSV UTF-8 (.csv) before uploading it. Comma and semicolon files are supported. Quote
                            identifier fields that contain the file delimiter, including SWHID origins or paths. An unquoted final label can contain
                            further delimiters. Quoted labels can span lines and use two double quotes for a literal quotation mark. SWHIDs receive
                            the same normalization and qualifier validation as manually entered values.
                        </p>
                        <p>
                            The preview shows stored citation labels for the same URL and relation type as the CSV row. A single stored label fills an
                            empty CSV label. If texts differ, choose the label for each relationship in <strong>Review URL labels</strong>. An
                            existing card for the same URL and relation type can be updated in place. Other exact duplicates are skipped. The same
                            identifier can have several relation types.
                        </p>
                        <p>
                            To apply a CSV label to earlier records, check individual occurrences by resource title and current text. The editor
                            applies the selection on the next manual <strong>Save Draft</strong> or <strong>Validate</strong>. Autosave and the
                            landing page preview save the open resource. You can review or discard pending updates in Related Works.
                        </p>

                        <h4>DOI and URL Citation Labels</h4>
                        <p>
                            When you leave a DOI or DOI resolver URL field, ERNIE looks up the work. Journal articles, conference contributions and
                            preprints receive APA 7 citations. The editor and clipboard use plain text. Landing pages display the italics for the
                            work’s publication type. A manually entered label takes precedence. You can also save an identifier when metadata is
                            unavailable. ERNIE then looks up the missing citation again in the background and once every night.
                        </p>
                        <p>
                            To update previously published labels, select rows in Resources or IGSNs and choose{' '}
                            <strong>Review citation labels</strong>. ERNIE offers a change when the stored text exactly matches the previous formatter
                            and the paper has a verified source. Compare both versions, check the desired entries, and choose{' '}
                            <strong>Apply selected</strong>.
                        </p>

                        <h4>On Resource Landing Pages</h4>
                        <p>
                            On regular Resource landing pages, <code>IsSupplementTo</code> identifiers appear in the dedicated{' '}
                            <em>Key Publication</em> card and <code>IsDocumentedBy</code> identifiers appear in the <em>Dataset Description</em> card.
                            These cards follow <em>License &amp; Rights</em> directly; all other identifiers remain in <em>Related Work</em>. IGSN
                            landing pages keep their existing relation layout.
                        </p>

                        <h4>Common Relation Types</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Cites / IsCitedBy:</strong> Citation relationships
                            </li>
                            <li>
                                <strong>IsSupplementTo:</strong> Supplementary material
                            </li>
                            <li>
                                <strong>IsPartOf / HasPart:</strong> Hierarchical relationships
                            </li>
                            <li>
                                <strong>IsNewVersionOf:</strong> Version relationships
                            </li>
                        </ul>
                    </>
                ),
            },
            {
                id: 'used-instruments',
                title: 'Used Instruments',
                icon: Link2,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Instrument Names and Diagnostics</h3>
                        <p>
                            In <strong>Used Instruments</strong>, select the instruments used to collect your dataset. XML and JSON imports and
                            existing resources opened in the editor use ERNIE&apos;s local PIDINST registry to fill in missing instrument names.
                            Existing curated names and the original persistent identifiers (PIDs) are preserved.
                        </p>
                        <h4>Understanding Instrument Messages</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Different identifiers:</strong> B2INST lists conflicting identifiers for the same instrument. ERNIE shows the
                                name when it can identify one registry record, but keeps your original PID. Review the displayed identifiers before
                                making any manual correction.
                            </li>
                            <li>
                                <strong>Name not found:</strong> The local registry has no matching name. The PID remains visible. Ask a Group Leader
                                or Admin to refresh PIDINST, then retry name resolution.
                            </li>
                            <li>
                                <strong>Multiple records:</strong> More than one registry record matches the identifier. ERNIE does not choose a name;
                                verify which instrument the PID should identify.
                            </li>
                            <li>
                                <strong>Registry unavailable or disabled:</strong> Your selected instruments are retained. Ask a Group Leader or Admin
                                to check PIDINST availability and activation. Adding instruments is disabled while the registry is unavailable.
                            </li>
                        </ul>
                        <h4>Retry and Save Resolved Names</h4>
                        <p>
                            Click <strong>Resolve names again</strong> in <strong>Used Instruments</strong> to retry against the current local
                            registry. This preserves your other unsaved form changes and does not download data from B2INST or DataCite. If a registry
                            update is needed, wait for a Group Leader or Admin to complete it before retrying. You can also retry after a temporary
                            resolution error.
                        </p>
                        <p>
                            Opening an existing resource only adds resolved names to the editor; it does not change the saved record. Use the normal
                            save action to retain newly resolved names. A new draft created by a Dashboard upload already contains the names available
                            locally at import time. Retrying resolution never replaces a PID automatically.
                        </p>
                    </>
                ),
            },
            {
                id: 'citation-manager',
                title: 'Related Item Manager',
                icon: Quote,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>
                            Related Items (DataCite {CURRENT_DATACITE_METADATA_SCHEMA_VERSION} <code>relatedItem</code>)
                        </h3>
                        <p>
                            The Related Item Manager complements plain <em>Related Identifiers</em> by allowing you to attach full metadata for
                            resources related to the one being registered, including title, authors, publication year, volume, issue, pages, and
                            publisher. This is especially useful when a related resource has no persistent identifier, or when the linked record
                            should remain visible even if the external DOI later becomes unavailable.
                        </p>
                        <p>You can open this workflow anywhere ERNIE lets you edit a resource.</p>

                        <h4>Where to find it</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                In the <strong>Resources</strong> list, select one resource, open <strong>Actions</strong>, and choose{' '}
                                <strong>Manage Related Items</strong>.
                            </li>
                            <li>
                                For a saved resource in the Data Editor, expand <strong>Related Items</strong> and choose{' '}
                                <strong>Manage Related Items</strong>.
                            </li>
                        </ul>
                        <p>
                            Press <kbd>Enter</kbd> or <kbd>Space</kbd> on a section heading such as <strong>Numbering</strong> to open or close it.
                            Use <kbd>Tab</kbd> to move forward and <kbd>Shift+Tab</kbd> to move back through the fields and buttons, including{' '}
                            <strong>Cancel</strong> and <strong>Save</strong>. The form scrolls to the focused control while the dialog title and{' '}
                            <strong>Close</strong> button stay in view.
                        </p>

                        <h4>Adding a Related Item</h4>
                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Auto-fill by DOI (recommended)">
                                <p>
                                    Enter a DOI in the identifier field and the form will pre-populate title, authors, year, volume, issue, pages and
                                    publisher from Crossref (with DataCite as fallback). You can override any field afterwards.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Choose Relation & Type">
                                <p>
                                    Select the relation type (e.g. <em>IsCitedBy</em>, <em>IsSupplementTo</em>) and the related item type (
                                    <em>JournalArticle</em>, <em>Book</em>, <em>Dataset</em>, …).
                                </p>
                                <p>
                                    Use the optional <em>Relation type information</em> field to explain the relationship, especially when choosing
                                    <em> Other</em>. Imported information appears when you edit the item. Edit it or clear the field and save to
                                    remove it. This information is included in DataCite exports.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Enter Titles, Creators & Contributors">
                                <p>
                                    Every related item requires at least one <em>MainTitle</em>. Creators support ORCID and ROR affiliations;
                                    contributors additionally carry a <em>contributorType</em> (Editor, Translator, …).
                                </p>
                                <p>
                                    ERNIE checks the check digits of ISBN, ISSN, EAN-13 and UPC identifiers and of ORCID iD, ISNI and ROR name and
                                    affiliation identifiers. A wrong check digit is shown while you edit, and the item cannot be saved until it is
                                    corrected. A creator or contributor with a wrong identifier gets an input to correct it and a{' '}
                                    <strong>Remove</strong> button that keeps the person and drops only the identifier.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={4} title="Save & Reorder">
                                <p>
                                    Related items are persisted immediately. Drag rows in the list to change their display order on the landing page.
                                    Switch between APA and IEEE preview styles and copy the formatted citation with one click.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <h4>Adding a Forthcoming Publication without a DOI</h4>
                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Use the Forthcoming Preset">
                                <p>
                                    Select <strong>Add forthcoming publication</strong>. ERNIE starts the regular Related Item form with{' '}
                                    <em>JournalArticle</em> and <em>IsSupplementTo</em> preselected; both values remain editable.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Enter the Available Metadata">
                                <p>
                                    Add at least the publication&apos;s <em>MainTitle</em> and any authors or bibliographic details already known.
                                    Leave the identifier and identifier type empty instead of inventing a placeholder DOI.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Save and Review">
                                <p>
                                    Save the item normally. ERNIE marks it as <strong>Identifier not yet available</strong> in the manager, review,
                                    and landing-page Related Work display, while valid DataCite exports omit the optional identifier.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={4} title="Add the DOI Later">
                                <p>
                                    Edit the same Related Item when the DOI has been registered, then add the DOI and identifier type. Updating the
                                    existing item preserves its metadata and avoids a duplicate relation.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <h4>Export &amp; Import</h4>
                        <p>
                            Related items are included in all DataCite exports (XML, JSON, JSON-LD) as <code>&lt;relatedItems&gt;</code>/
                            <code>relatedItems</code>. The Schema.org landing page <code>citation</code> block includes only outgoing{' '}
                            <code>Cites</code> and <code>References</code> related items. Incoming and structural relationships remain in the DataCite
                            exports and the landing page relation sections. XML uploads with <code>&lt;relatedItems&gt;</code> blocks are parsed on
                            import and pre-filled in the editor. The DataCite JSON import path imports related items automatically.
                        </p>

                        <h4>On the Landing Page</h4>
                        <p>
                            On regular Resource landing pages, <code>IsSupplementTo</code> related items appear in the dedicated{' '}
                            <em>Key Publication</em> card and <code>IsDocumentedBy</code> related items appear in the <em>Dataset Description</em>{' '}
                            card directly after <em>License &amp; Rights</em>. All other related items appear in the <em>Related Work</em> section
                            under the <em>Citations</em> heading. Related items retain their <em>Inline metadata</em> badge in either location. If an
                            item has a DOI or URL identifier, its entry links to the external resource. IGSN landing pages keep their existing
                            relation layout.
                        </p>
                        <p>
                            Related Identifiers with a stored citation label show a <strong>Copy citation</strong> action beside the entry. Visitors
                            can use it to copy the complete stored citation without opening the linked resource.
                        </p>
                    </>
                ),
            },
            {
                id: 'funding-references',
                title: 'Funding References',
                icon: Coins,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Acknowledging Funding Sources</h3>
                        <p>
                            Document the funding sources that supported your research. The documentation follows the same wording and order as the
                            editor.
                        </p>

                        <h4>Editor Fields</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Funder Name:</strong> Search by organization name, ROR ID, ROR URL, or Name (ROR ID). Select a matching local
                                directory record to confirm the identifier. A supplied name is preserved; entering only an ID uses the directory name.
                            </li>
                            <li>
                                <strong>Funder Identifier:</strong> ROR, Crossref Funder ID, ISNI, GRID, or Other identifier shown as a badge after a
                                funder match is selected. Older entries without a stored type show the type detected from the identifier. ROR and ISNI
                                identifiers with a wrong check digit show a warning; <strong>Save Draft</strong> keeps them, <strong>Validate</strong>{' '}
                                rejects them.
                            </li>
                            <li>
                                <strong>Show award details:</strong> Expands the optional award fields for grant-level metadata.
                            </li>
                            <li>
                                <strong>Award/Grant Number:</strong> Grant, award, or project number.
                            </li>
                            <li>
                                <strong>Award URI:</strong> URL for the award or project record.
                            </li>
                            <li>
                                <strong>Award Title:</strong> Title of the funded project.
                            </li>
                        </ul>

                        <h4>Common Funders</h4>
                        <p>
                            Search for your funder by name or ROR identifier. Review the organization and ID, then confirm the suggestion by mouse or
                            keyboard. If an ID is not in the local directory, correct it or explicitly use the institution name without an identifier.
                        </p>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Tip:</strong> Including funder information improves discoverability and helps funders track research outputs.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'portal-search',
                title: 'Data Portal Search',
                icon: Globe,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Searching Published Records in the Portal</h3>
                        <p>
                            The public Data Portal at <code>/doi-search</code> lets you explore published DOI resources, while the IGSN Portal at{' '}
                            <code>/igsn-search</code> is the supported search and map interface for published physical samples. Both support text,
                            free-keyword, spatial, temporal, and community filters. Each portal also offers filters tailored to its records. Every
                            filter state is stored in the URL, so filtered views can be bookmarked and shared.
                        </p>

                        <h4>Finding the Right Service</h4>
                        <p>
                            The public <a href="/find">Find overview</a> at <code>/find</code> introduces the <a href="/doi-search">Data Portal</a>{' '}
                            for research data and scientific software, the <a href="/igsn-search">IGSN Portal</a> for physical samples, Communities,
                            and Research Infrastructures at GFZ. Follow the links on the overview to open the service you need. No sign-in is required
                            to use the overview or either portal.
                        </p>
                        <p>
                            On the public homepage and in either portal, open <strong>Find</strong> and select <strong>Overview</strong>. Overview is
                            the first entry, followed by Data Portal, Communities, and IGSN Portal. On smaller screens, open the menu and select
                            Overview in the Find group. You can return to the overview from either portal using the same navigation.
                        </p>

                        <h4>Exploring Communities</h4>
                        <p>
                            In the main menu,{' '}
                            <a href={publicCommunitiesEnabled ? '/communities' : gfzDataServicesUrls.communities}>Find → Communities</a>
                            opens the catalogue. When the local catalogue is disabled, this link opens the GFZ Data Services website.
                        </p>
                        <p>
                            To open the <a href="/communities">local Communities catalogue</a>, select <strong>Communities</strong> on the Find
                            overview or under <strong>Services</strong> on the homepage. The catalogue lists communities with published DOI resources.
                            Each hexagon opens the Data Portal with that community selected in the Communities filter. You can refine the search while
                            keeping the selection, share its URL, or use Clear to reset the filters.
                        </p>
                        <p>
                            Follow About this community or open the <a href="/communities/description">Community Descriptions</a> to learn about the
                            participating communities. Select a heading to open or close its description; several descriptions can stay open together.
                            Use Direct link to bookmark or share an individual description. Following that link opens and focuses the corresponding
                            heading automatically. These pages are public and require no sign-in.
                        </p>

                        <h4>Starting with a Science Topic</h4>
                        <p>
                            Open the <a href="/">GFZ Data Services homepage</a> and choose a subject under <strong>Explore by science topic</strong>.
                            Topics appear as hexagons on tablets and desktops and as labelled image cards on smartphones. Selecting a topic, such as{' '}
                            <a href="/doi-search?topic=volcanism">Volcanism</a>, opens the Data Portal with that topic already applied.
                        </p>
                        <p>
                            The selected subject appears in the <strong>Science topic</strong> panel below the search field. On smaller screens, open
                            the <strong>Filters</strong> drawer to find this panel. Science topics apply to the DOI Data Portal; they are not filters
                            in the IGSN Portal.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                Refine the text search or add other filters: the topic remains active and combines with those selections. The URL
                                preserves the topic so you can bookmark or share the filtered view.
                            </li>
                            <li>
                                Result counts, map features, and cluster members use the same active topic. Switching between Results and Map or
                                panning and zooming the map keeps the topic selected.
                            </li>
                            <li>
                                Use the X button beside the topic name to remove only the topic while keeping the search and other filters. The result
                                list returns to its first page. Use Clear to reset all filters, including the topic.
                            </li>
                        </ul>

                        <h4>Filter Order and Active Selections</h4>
                        <p>
                            Filter groups without an active URL filter start collapsed. Below the <strong>Search</strong> field, the Data Portal
                            orders them as <strong>Community</strong>, <strong>Resource Type</strong>, <strong>Location</strong>,{' '}
                            <strong>Thesaurus Keywords</strong>, <strong>Publication Year</strong>, and <strong>Time</strong>. The IGSN Portal uses{' '}
                            <strong>Community</strong>, <strong>Sample Type</strong>, <strong>Material</strong>, <strong>Classification</strong>,{' '}
                            <strong>Geological Age</strong>, <strong>Geological Unit</strong>, <strong>Location</strong>,{' '}
                            <strong>Publication Year</strong>, and <strong>Time</strong>. When you open a bookmarked or shared URL, every group
                            containing an active filter opens automatically so its applied selections remain visible.
                        </p>

                        <h4>Exploring Results on the Map</h4>
                        <p>
                            The map loads the records in the currently visible area. Pan or zoom to explore another region. Nearby records are
                            combined into numbered, color-coded clusters to keep large result sets easy to navigate. The Data Portal uses colors for
                            Resource Types. In the IGSN Portal, colors represent the top-level Material category instead, and each cluster segment
                            shows that material&apos;s share of the locations in the cluster.
                        </p>
                        <p>
                            The background map is provided by OpenFreeMap and prefers English labels for countries, regions, cities, roads, water
                            features, terrain, and points of interest. Where no English label is available, the local OpenStreetMap name is shown. If
                            the background is temporarily unavailable, the portal displays a separate notice. Reload the page later or contact support
                            if the problem continues. Search results, filters, and ERNIE&apos;s record markers and shapes remain separate from the
                            background service.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Click a cluster, or zoom in, to separate it into smaller clusters and individual records</li>
                            <li>
                                If several records share the same location, click their cluster at maximum zoom to inspect them in a spread or a
                                paginated list
                            </li>
                            <li>Click an individual marker or shape to open its record preview, including Material and Sample Type for IGSNs</li>
                            <li>
                                A single box, polygon, or line has a normal marker. Its outline appears when you zoom in far enough to inspect the
                                geographic detail.
                            </li>
                            <li>
                                Results without a position and results that cover the whole globe have no marker. A note on the map names their
                                number, for example 17 of 19 results.
                            </li>
                            <li>
                                Both portals start with <strong>Filter by map area</strong> on and the whole world selected. The worldwide list
                                includes records without coordinates. Zoom, pan, or apply coordinates under <strong>Location</strong> to search a
                                region.
                            </li>
                            <li>
                                Turn the switch off to explore the map independently of the results. The search link remembers this choice when you
                                browse pages, reload, or share it. Clear all filters to return to the worldwide search with the switch on.
                            </li>
                            <li>
                                IGSN values marked Not applicable, records without Material, and unexpected legacy Material values have separate
                                legend entries and marker styles
                            </li>
                        </ul>

                        <h4>Text Search and Free Keyword Suggestions</h4>
                        <p>
                            The single <strong>Search</strong> field accepts arbitrary text and suggests free keywords used by published records after
                            you enter at least two characters. Choose a suggestion to add it as an exact keyword chip. You can combine text with
                            multiple keyword chips and remove each chip independently.
                        </p>
                        <p>
                            The suggestions menu closes when no keywords match or you have already selected every match. Press Escape to close the
                            menu, even while keywords are loading or after a lookup error. Your search text stays in the field. With no suggestion
                            highlighted, press Enter to search for the text you typed, even when the menu is closed. The magnifying-glass button also
                            runs a full-text search.
                        </p>
                        <p>
                            If you enter several words, both portals find the records that contain all of them. The order of the words and the
                            distance between them do not matter, and the words can occur in different fields, such as the title and an author name. To
                            find words only as an exact phrase, put them in quotation marks, for example <code>&quot;Rock from Ornavasso&quot;</code>.
                            The search fields of the <strong>Resources List</strong> and the <strong>IGSNs List</strong> treat words and quotation
                            marks in the same way.
                        </p>
                        <p>
                            In both the DOI Data Portal and the IGSN Portal, normal text search also finds Authors, Contributors, and Contact Persons
                            by person or institution name. Name matching is case-insensitive and accepts partial names, given-name/family-name order
                            in either direction, and compact forms without spaces or punctuation. For example, <code>Hans Peter</code>,{' '}
                            <code>Peter Hans</code>, and <code>HansPeter</code> can find the same person. Spelling mistakes are not corrected, and
                            stored contact email addresses are not part of the public search.
                        </p>
                        <p>
                            When a name matches, the result row identifies the matching party with the full labels <strong>Contact Person</strong>,{' '}
                            <strong>Author</strong>, and <strong>Contributor</strong>. Several roles for the same identity are combined, while several
                            matching identities appear separately. Results found only through another metadata field do not show a party label.
                        </p>
                        <p>
                            The IGSN Portal also searches <strong>Local accession number</strong> and <strong>Local sample name</strong> values. When
                            either matches, the result row shows its field label and the matching value. Enter <code>*</code> anywhere in an IGSN text
                            query to replace any number of characters, including none; multiple asterisks are allowed. For example,{' '}
                            <code>Geo*12</code> can match <code>Geo-Access-12</code>, and <code>Han*Peter</code> can match a person name. Without an
                            asterisk, the IGSN Portal keeps its usual partial-text search. An asterisk alone shows all published IGSNs allowed by the
                            active filters. Free-keyword suggestions and exact keyword chips work as before.
                        </p>

                        <h4>DOI Thesaurus Keywords</h4>
                        <p>
                            In the DOI Portal, all controlled vocabularies share one hierarchy in the <strong>Thesaurus Keywords</strong> card. It
                            initially shows only the names of the available vocabularies, such as Science Keywords, Platforms, or GEMET Thesaurus.
                            Expand a vocabulary and then only the branches you need to browse terms used by published records.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Select a parent node to include matching descendant terms automatically</li>
                            <li>Select multiple thesaurus nodes to combine them with AND logic</li>
                            <li>Remove individual selections from the chips above the tree without resetting the other filters</li>
                        </ul>

                        <h4>IGSN Sample Metadata</h4>
                        <p>
                            The IGSN Portal replaces the DOI thesaurus and resource-type controls with filters for <strong>Sample Type</strong>,{' '}
                            <strong>Material</strong>, <strong>Classification</strong>, <strong>Geological Age</strong>, and{' '}
                            <strong>Geological Unit</strong>. Counts next to the available values reflect the current search and the other active
                            filters.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Multiple Sample Types or Materials are alternatives and use OR logic</li>
                            <li>Selecting a Material parent also includes all of its descendants</li>
                            <li>Multiple Classifications, Geological Ages, or Geological Units use AND logic within their filter</li>
                            <li>Selected values remain visible as removable chips even when their combination has no results</li>
                        </ul>

                        <h4>Responsive Filters and Views</h4>
                        <p>
                            On larger screens, the filter sidebar scrolls independently from the results and map and both side areas can be collapsed.
                            On smaller screens, open the filters in the <strong>Filters</strong> drawer and use the <strong>Results</strong> and{' '}
                            <strong>Map</strong> controls to switch between the two views.
                        </p>

                        <h4>Other Portal Filters</h4>
                        <p>
                            Community, publication year, temporal range, and spatial map filters work in both portals. Resource Type and Thesaurus
                            Keywords are DOI-specific; the IGSN scope is fixed to physical samples and uses the five sample-metadata filters instead.
                            All controls work together with the unified search. Open the Community section to browse its alphabetically ordered values
                            and current resource counts directly, or narrow the list with the inline search. When the result set refreshes, the
                            current results stay visible until the new response arrives.
                        </p>
                        <p>
                            To see only records from certain years, open <strong>Publication Year</strong>, enter the first year under{' '}
                            <strong>From</strong> and the last year under <strong>To</strong>, and select <strong>Apply</strong>. Both years are
                            included, and you can leave one field empty. Records without a publication year are not shown while this filter is active.
                            The <strong>Time</strong> filter is different: it uses the dates when data was created or collected, or the period that it
                            covers.
                        </p>
                        <p>
                            In the temporal range filter, <strong>Coverage</strong> uses the periods from{' '}
                            <strong>Spatial and Temporal Coverage</strong>. It is available as soon as a published record has such a period.
                        </p>

                        <h4>Sorting Results</h4>
                        <p>
                            Use <strong>Sort by</strong> above the results list in either portal to choose the order. The portal then opens the first
                            page. Your order stays when you search, change filters, or choose <strong>Clear all filters</strong>, and it is part of
                            the link that you copy.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Relevance</strong> is available after you enter a search text, and is then the default. A record whose DOI,
                                IGSN, or sample name is exactly your search text comes first. Next are records with the whole text in a title, then
                                all words in a title, and then some of the words in a title. Last are matches in other fields, such as names,
                                keywords, or descriptions. Within each of these groups, newer publication years come first.
                            </li>
                            <li>
                                <strong>Recently added</strong> starts with the records that were published last in the portal. This is the default
                                without a search text.
                            </li>
                            <li>
                                <strong>Publication year</strong> starts with the newest or the oldest year. Records without a publication year come
                                last.
                            </li>
                            <li>
                                <strong>Title</strong> sorts from A to Z or from Z to A by the main title.
                            </li>
                        </ul>

                        <h4>Choosing Results per Page</h4>
                        <p>
                            Use <strong>Results per page</strong> above the results list in either portal to choose 20, 50, or 100 results per page.
                            The default is 20. Changing the page size opens the first page of your current search with its filters applied.
                        </p>
                        <p>
                            Each portal remembers its own selection in your browser. The current page size applies when you search, change filters, or
                            choose <strong>Clear all filters</strong>. If a bookmark or shared link specifies a page size, the portal opens with that
                            size.
                        </p>

                        <h4>Result Preview</h4>
                        <p>
                            Portal result rows stay compact for faster scanning. If a title is too long for the available row width, ERNIE truncates
                            it responsively so author and year metadata stay visible.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Select the small information button on the left of a result to open its details</li>
                            <li>The button works by mouse, touch, and keyboard; merely hovering over a row no longer opens a preview</li>
                            <li>The preview loads the APA 7 citation and abstract on demand and lets you copy the citation</li>
                        </ul>
                    </>
                ),
            },
            {
                id: 'landing-pages',
                title: 'Landing Pages',
                icon: Globe,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Creating Landing Pages</h3>
                        <p>
                            Landing pages are public-facing pages for your datasets. A published landing page is <strong>required</strong> before DOI
                            registration. Beginner users can create, edit, preview, and publish landing pages for the training workflow.
                            {permissions.deleteResources && ' Curators and above can also delete draft landing pages.'}
                        </p>
                        <h4>Reading Public Usage Statistics</h4>
                        <p>
                            The <strong>Usage</strong> module on published DOI and IGSN pages shows unique regular views since COUNTER activation.
                            Views include landing-page visits, public metadata retrievals, and download-link clicks. DOI pages also show download
                            clicks; IGSNs have views only. Downloads measure link clicks, not completed transfers from external servers.
                        </p>
                        <p>
                            Expand <strong>Monthly data table</strong> to read the chart values and coverage labels. Check the data-through date and
                            last aggregation time: completed UTC days are processed nightly, and partial months or missing observations are marked.
                            Before activation or the first aggregation, the module explains why values are not available yet. Preview and draft pages
                            do not collect usage, and visits while signed in are excluded.
                        </p>
                        <p>
                            Follow{' '}
                            <a href="/usage-statistics" className="underline">
                                How we count
                            </a>{' '}
                            for the counting method and privacy policy. From a published landing page, use <strong>Back to resource</strong> or{' '}
                            <strong>Back to IGSN sample</strong> to return to the same item. Review links and editor previews open the method in a new
                            tab so you can continue working in the original one. Admins and Group Leaders can configure module visibility in a custom
                            template; hiding Usage does not stop collection.
                        </p>
                        <h4>Reading Coverage Descriptions on the Map</h4>
                        <p>
                            The map on a landing page or preview follows your system’s light or dark theme. OpenFreeMap shows each geographic name in
                            English when available and uses the local name otherwise. If the map background is unavailable, you can still select
                            markers and shapes to read the original coverage descriptions.
                        </p>
                        <p>
                            On dataset and IGSN landing pages, including previews, click a described point, bounding box, polygon, line, or line
                            waypoint to open its coverage description in a popup beside the object. Every waypoint of a line opens the same
                            description as the line. Objects without a description remain visible without this action. Hover over a line waypoint to
                            see its latitude and longitude, even when it has no description.
                        </p>
                        <p>
                            The popup shows the complete description with its line breaks. Long text wraps and can be scrolled. Opening another
                            described object replaces the previous popup.
                        </p>
                        <p>
                            To use the keyboard, press <strong>Tab</strong> to focus a described map object, then <strong>Enter</strong> or{' '}
                            <strong>Space</strong> to open its popup. Focus moves to the description text. Use <strong>Page Down</strong> to scroll
                            long descriptions, or press <strong>Tab</strong> to reach <strong>Close popup</strong> and activate it with{' '}
                            <strong>Enter</strong> or <strong>Space</strong>.
                        </p>
                        <p>
                            Close the popup with its <strong>×</strong> button, <strong>Escape</strong>, or a click on an empty part of the map. When
                            you close it from inside the popup, focus returns to the map object that opened it. If you have moved focus outside the
                            popup, it stays there.
                        </p>
                        <h4>Downloading Metadata</h4>
                        <p>
                            On published Resource landing pages, <strong>Download Metadata</strong> offers the DataCite formats and, for eligible
                            resource types, an <strong>ISO 19115</strong> row with <strong>XML</strong> and <strong>JSON</strong> buttons. XML uses
                            ISO 19115-3:2023; JSON uses <strong>ISO/TR 19115-4</strong>. No separate activation is needed for ISO JSON. The button
                            tooltips and accessible labels identify the standard and the JSON preview status.
                        </p>
                        <p>
                            ISO JSON is available for Dataset, Collection, Model, Instrument, Service, Software, Computational Notebook, Workflow,
                            Interactive Resource, and Image records. IGSNs and Physical Objects do not offer ISO JSON. Other resource types are
                            outside the supported ISO profile. Template settings may hide the Download Metadata section.
                        </p>
                        <p>
                            The JSON format is marked <strong>Preview</strong> because it implements a selected schema version and does not claim
                            support for the entire ISO metadata model. This label does not prevent downloads from published pages. It is separate from
                            the landing-page preview used before publication.
                        </p>
                        <p>
                            Published IGSNs and Physical Objects also offer <strong>IGSN Core 2.0</strong> as XML, with links to the published schema
                            and the public{' '}
                            <a href={`${pathPrefix}/schemas/igsn/2.0/docs`} className="underline">
                                IGSN Core guide
                            </a>
                            . This uses the published Core schema without Geo or Bio extensions. ERNIE validates each file before download. Missing
                            required metadata or validation failures show an error instead of downloading an invalid file.
                        </p>
                        <h4>DCAT-AP Resource Metadata</h4>
                        <p>
                            When enabled for this installation, <strong>DCAT-AP 3.0.1</strong> offers an <strong>RDF/XML</strong> download using the
                            EU base profile for published Dataset, Collection, Model, Image, and Sound records. IGSNs and Physical Objects are
                            excluded. A valid DOI, a main title, and an Abstract are required. Missing required metadata hides DCAT-AP until
                            corrected; other metadata formats remain available. Template settings may hide the Download Metadata section.
                        </p>
                        <p>
                            The landing-page download and OAI-PMH use the same metadata with <code>metadataPrefix=dcat_ap</code>. If a previously
                            available record becomes ineligible or is unpublished, harvesters receive a deleted header for this format. Restoring
                            eligibility makes the record available again with a new harvest timestamp. Eligible tombstones retain metadata and the
                            withdrawal notice, without direct data downloads. See the{' '}
                            <a href="/oai-pmh/docs" className="underline">
                                OAI-PMH harvesting guide
                            </a>{' '}
                            for incremental harvesting and restarting after an invalid resumption token.
                        </p>
                        <h4>EPOS-DCAT-AP 3.0 Resource Metadata</h4>
                        <p>
                            Eligible datasets, collections, models, images and sounds offer an additional RDF/XML download when EPOS is enabled. Each
                            title and abstract language version is included as a separate text value. OAI-PMH provides the same record with
                            <code> metadataPrefix=epos_dcat_ap</code>. The optional <code>epos-msl</code> set selects the project subset.
                        </p>
                        {userRole === 'admin' && (
                            <p>
                                DCAT-AP is disabled by default. Before rollout, the operator runs <code>dcat-ap:audit</code> and reviews its findings,
                                then enables <code>DCATAP_ENABLED</code> and refreshes the application configuration. Run <code>dcat-ap:sync</code>{' '}
                                before reopening public traffic so existing records receive a current harvest timestamp. Repeat synchronization before
                                re-enabling the format. The environment examples document the optional catalog settings; Docker deployments require
                                recreating the PHP containers after environment changes.
                            </p>
                        )}
                        <h4>Metadata Downloads in Previews</h4>
                        <p>
                            The <strong>Download Metadata</strong> section remains visible while you review a Resource or IGSN landing page. Selecting
                            a DataCite format, IGSN Core for physical objects, an eligible ISO format (ISO XML and ISO JSON for Resources, ISO XML for
                            IGSNs), or DCAT-AP for supported Resources shows a notice that metadata downloads become available after registration with
                            DataCite. DCAT-AP downloads are unavailable in previews. On the published landing page, the same actions download the
                            available metadata representations directly.
                        </p>
                        <h4>Newer-Version and Superseded Notices</h4>
                        <p>
                            Resource and IGSN landing pages show a prominent notice when the metadata contains <code>IsPreviousVersionOf</code> or{' '}
                            <code>IsObsoletedBy</code>. Resource pages keep it below the Hero; IGSN templates may place the Version Notice in either
                            column but cannot hide it. The notice links every identified target and uses a stronger warning when the current record
                            has been superseded. It remains visible even when Related Work is collapsed or its relation type is hidden; the complete
                            relation can still also appear in Related Work.
                        </p>
                        <p className="text-sm text-muted-foreground">
                            If a version relation points to a Related Item without an identifier, ERNIE shows its title as plain text until an
                            identifier is added. DOI targets are deduplicated across equivalent bare, resolver-URL, and case variants, while non-DOI
                            identifiers preserve their original casing.
                        </p>
                        <p>
                            Controlled thesaurus keywords on GFZ-hosted landing pages keep their hierarchy. ERNIE shows a compact breadcrumb on the
                            label, exposes the full path on hover, uses darker linked badges for controlled terms and lighter blue badges for free
                            keywords, and opens the matching portal filter either from the label itself or from the dedicated magnifying-glass action.
                        </p>
                        <h4>Expanding Long Metadata Lists</h4>
                        <p>
                            Long keyword, creator, contributor, and funder lists initially show only the configured number of entries. On small
                            screens, long <strong>Related Work</strong> lists are shortened in the same way. Activate the contextual{' '}
                            <strong>Show all</strong> control to reveal the complete list. Once expanded, the same control consistently reads{' '}
                            <strong>Show less</strong>; activate it again to return to the shortened list.
                        </p>
                        <p>
                            Choose <strong>Add Download URL</strong> to enter the primary download address. On a normal landing page, without a
                            primary URL or imported download files, the landing page automatically offers the data request section. Adding a URL
                            switches to automatic downloads; removing the last primary URL switches back. Additional Links alone do not replace the
                            request section. An active tombstone disables both downloads and data requests.
                        </p>
                        <p>
                            The URL field suggests domains and full URLs from existing downloads. Admins and Group Leaders can add URL prefixes and
                            arrange the domain suggestions under <strong>Settings / Download URL suggestions</strong>, using drag and drop or the move
                            buttons, then <strong>Save Changes</strong>. New domains follow the configured order. Fresh GFZ installations offer{' '}
                            <code>https://datapub.gfz.de/download</code> first automatically. Saved changes, including an empty list, replace this
                            default. Other repositories can configure their own prefixes. You can always type another valid URL.
                        </p>
                        <p>
                            The optional <strong>Button label</strong> defaults to <strong>Download data and description</strong>. Imported files take
                            precedence over the primary URL and retain their read-only URLs and existing format and size assignments. Their button
                            labels remain editable. Edit resource formats and sizes in the Data Editor&apos;s <strong>Format &amp; Size</strong>
                            section; landing-page setup no longer contains these fields. Empty labels use the default label for a single file or
                            numbered labels such as <strong>Download (1)</strong> for several files.
                        </p>
                        <p>
                            Previously hidden downloads remain hidden. For these records, choose <strong>Activate downloads</strong> and save to make
                            them available. Opening the dialog, editing other fields or importing metadata does not activate them. Preview shows your
                            proposed changes without changing the published page. The former general availability checkbox is no longer needed.
                        </p>
                        <p>
                            Data requests go to the designated contact persons and the configured data publication team. If no email recipient is
                            available, ERNIE displays that information instead of an unusable contact form. The independent{' '}
                            <strong>License &amp; Rights</strong> section remains visible whenever rights metadata exists.
                        </p>
                        <h4>Legacy Creator and Contact Consolidation</h4>
                        <p>
                            A legacy person recorded separately as a Creator and Contributor may appear only once in landing-page credits and contact
                            entries. ERNIE consolidates rows for the same stored entity or valid ORCID, and also accepts one unambiguous normalized
                            full-name match. Reordered names require at least three name parts and the <strong>Contact Person</strong> role. Ambiguous
                            names and conflicting ORCIDs remain separate.
                        </p>
                        <p>
                            The Creator name stays visible while contributor roles, affiliations, and non-conflicting identifier metadata are added.
                            Contact messages still use the email and route of the actual contact row. This consolidation is display-only: it does not
                            merge stored people or change DataCite exports and citations.
                        </p>
                        <h4>Expanding Citation Authors</h4>
                        <p>
                            When a landing-page template limits the number of citation authors, the citation ends its shortened author list with an
                            interactive <strong>et al.</strong> control. Activate it to show every author inline. The same control then reads{' '}
                            <strong>Show fewer authors</strong> and collapses the list again; keyboard focus stays on the control in both states. The
                            copy action uses whichever compact or expanded citation is currently visible.
                        </p>
                        <h4>Versioned Landing-Page Citations</h4>
                        <p>
                            When version metadata is available, the citation in the landing-page Hero and the{' '}
                            <strong>GFZ Data Services (legacy)</strong> option under <strong>Cite this Resource</strong> show it between the resource
                            title and publisher, for example <code>V. 0003.</code> Resource and IGSN landing pages without version metadata keep the
                            previous citation format without a version placeholder. The five official citation styles continue to determine their own
                            version output.
                        </p>
                        <h4>License Display</h4>
                        <p>
                            The independent <strong>License &amp; Rights</strong> section is available on Resource and IGSN landing pages, regardless
                            of whether files can be downloaded or data must be requested through a contact form. Creative Commons licenses show both
                            the full license name and the conventional short notation, for example{' '}
                            <strong>Creative Commons Attribution 4.0 International (CC BY 4.0)</strong>. The badge remains linked to the license text
                            when a URL is available, and its tooltip shows the SPDX identifier.
                        </p>
                        <p>
                            Imported rights statements that have not yet been matched to the trusted local catalog remain visible as neutral text with
                            an optional safe web link. This presentation preserves the source metadata without claiming an unreviewed SPDX or Creative
                            Commons identity.
                        </p>
                        <p>
                            From an unpublished record in the Data Editor, click <strong>Preview LP</strong> in the bottom-right action bar to save
                            the current metadata while preserving its workflow state and open the landing-page flow. Published and Dead records use{' '}
                            <strong>Show LP</strong> to open the existing public landing page or external page directly. If an unpublished resource
                            has no landing page, ERNIE opens the setup modal and automatically opens the preview after you create it.
                        </p>

                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Navigate to Resources">
                                <p>
                                    Go to <code>/resources</code> and find your dataset.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Create Landing Page">
                                <p>
                                    Select the resource and click the <strong>Set up landing page</strong> quick action in the bulk toolbar, or use{' '}
                                    <strong>Preview LP</strong> directly in the Data Editor.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Preview">
                                <p>Review how the landing page will appear before publishing.</p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={4} title="Share Preview (Optional)">
                                <p>Generate a preview URL to share with authors before publication.</p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={5} title="Publish">
                                <p>
                                    Set status to <strong>"Public"</strong> to enable DOI registration.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950">
                            <p className="text-sm text-red-900 dark:text-red-100">
                                <strong>Important:</strong> A registered DOI should continue to resolve to a landing page. If its data becomes
                                permanently unavailable, activate a tombstone page to keep a public explanation, citation, and metadata available.
                            </p>
                        </div>

                        <h3>Tombstone Landing Pages</h3>
                        <p>
                            Use a tombstone when a Resource is permanently unavailable, for example because its data was lost, retracted, or removed
                            for legal reasons. Curators, Group Leaders, and Admins can activate and restore tombstones. Activation requires an
                            existing Resource DOI that is already Registered or Findable in the configured DataCite repository, plus a title,
                            creators, publication year, and publisher for the citation. Tombstones are not available for IGSNs. The option is shown
                            only after DataCite confirms registration, regardless of the local workflow status. Preview LP and the registration setup
                            in the Data Editor do not offer tombstone settings.
                        </p>
                        <p>
                            The public tombstone uses the default Resource landing page design and retains the DOI, citation, metadata, and contact
                            information. It shows the reason, public explanation, and activation date. All data access is disabled, including primary
                            download URLs, imported files, additional download links, and data requests. The Resource automatically becomes{' '}
                            <strong>Dead</strong> and is hidden from public portal discovery, while its tombstone remains publicly accessible.
                        </p>
                        <p>
                            On <code>/resources</code>, choose <strong>Dead</strong> in the <strong>Status</strong> filter to find Resources with an
                            active tombstone. In the Data Editor, <strong>Show LP</strong> opens the public tombstone directly. Its DOI remains
                            read-only while the tombstone is active; metadata corrections remain possible. The setup section opens automatically for
                            active tombstones and remains accessible if DataCite verification is temporarily unavailable.
                        </p>
                        {userRole !== 'beginner' && permissions.manageLandingPages && (
                            <>
                                <h4>Activating a Tombstone</h4>
                                <WorkflowSteps>
                                    <WorkflowSteps.Step number={1} title="Open Tombstone Settings">
                                        <p>
                                            Select exactly one Resource on <code>/resources</code>, click <strong>Set up landing page</strong>, and
                                            expand the <strong>Tombstone page</strong> section at the bottom of the{' '}
                                            <strong>Setup Landing Page</strong> modal.
                                        </p>
                                    </WorkflowSteps.Step>
                                    <WorkflowSteps.Step number={2} title="Explain the Unavailability">
                                        <p>
                                            Choose a <strong>Reason</strong> and enter the required <strong>Public explanation</strong>. Use{' '}
                                            <strong>Preview tombstone page</strong> to review the explanation before publishing it.
                                        </p>
                                    </WorkflowSteps.Step>
                                    <WorkflowSteps.Step number={3} title="Confirm Activation">
                                        <p>
                                            Check the confirmation describing the change to Dead, disabled data access, portal removal, and DataCite
                                            update. Then click <strong>Activate tombstone page</strong>.
                                        </p>
                                    </WorkflowSteps.Step>
                                </WorkflowSteps>
                                <p>
                                    DataCite synchronization runs in the background, sets the DOI to <strong>Registered</strong>, and points it to the
                                    tombstone URL. The modal shows its progress and any failure. A failed synchronization does not undo the saved
                                    landing page change. Use <strong>Retry DataCite sync</strong> to retry the saved change; unsaved reason and
                                    explanation edits are preserved. Use <strong>Save tombstone explanation</strong> to save those edits separately.
                                </p>
                                <h4>Restoring a Resource</h4>
                                <p>
                                    When the Resource is available again, reopen the same setup modal, confirm that it is available, and click{' '}
                                    <strong>Restore landing page</strong>. ERNIE restores the previous landing page configuration, including its
                                    published or draft status, and synchronizes the previous DOI state and target URL with DataCite. The Resource
                                    leaves Dead and returns to the status determined by its restored configuration.
                                </p>
                                <p>
                                    If no landing page existed before activation, choose whether to{' '}
                                    <strong>Publish the restored default landing page</strong> before confirming restoration. After restoration
                                    synchronization completes, normal DOI publication becomes available again.
                                </p>
                            </>
                        )}

                        <h3>Additional Download Links</h3>
                        <p>
                            You can add up to <strong>10 additional download links</strong> to a landing page. These appear below the primary download
                            button and are useful for linking to supplementary data, documentation, or related files hosted on external servers.
                        </p>

                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Open Landing Page Setup">
                                <p>
                                    Select the resource on <code>/resources</code> and click <strong>Set up landing page</strong> in the bulk toolbar
                                    to open the setup modal.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Add Links">
                                <p>
                                    In the <strong>"Additional Links"</strong> section, click <strong>"Add Link"</strong> and enter a URL and label
                                    for each link.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Reorder via Drag &amp; Drop">
                                <p>Drag the handle on each link to rearrange the display order on the landing page.</p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={4} title="Save">
                                <p>
                                    Click Save to persist the links. They will appear on the preview immediately and on the public landing page once
                                    it is published.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Note:</strong> Additional links are only available for GFZ-hosted landing pages, not for external or IGSN
                                templates.
                            </p>
                        </div>

                        <h3>External Landing Pages</h3>
                        <p>
                            Instead of hosting a generated landing page, you can redirect the DOI to an external URL. This is useful when the dataset
                            already has a landing page on another platform.
                        </p>

                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Select External Template">
                                <p>
                                    In the landing page setup modal, choose <strong>"External Landing Page"</strong> from the template dropdown.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Choose Domain & Path">
                                <p>
                                    Select a preconfigured domain and enter the path to the external landing page. A preview of the resulting URL is
                                    shown below the inputs.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Publish">
                                <p>
                                    Follow the same publish workflow as for regular landing pages. The DOI will resolve via a 301 redirect to the
                                    external URL.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Note:</strong> Available domains are managed by administrators in Data Editor Settings. If you need a domain
                                that is not listed, contact your administrator.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'landing-page-templates',
                title: 'Landing Page Templates',
                icon: LayoutTemplate,
                minRole: 'group_leader',
                content: (
                    <>
                        <h3>Custom Landing Page Templates</h3>
                        <p>
                            Admins and Group Leaders can create custom landing page templates to control the layout, branding, and type visibility of
                            landing pages. Custom templates are cloned from the built-in <strong>Templates Resources</strong> or{' '}
                            <strong>Templates IGSN</strong> copy template and allow customization of section order, module visibility, header logo,
                            displayed Date Types, and displayed Relation Types. Both template types can be assigned to any number of communities
                            through independent assignment slots, including the GFZ community. Custom templates may also remain unassigned. Every
                            community always has one persistent Resource assignment and one persistent IGSN assignment. New communities start on the
                            matching copy templates; removing a community from a custom template moves it back to that type's copy template
                            automatically. A landing page in automatic mode inherits the compatible template assigned to its community. An explicit
                            landing-page selection always overrides community inheritance. The two copy templates stay pinned at the top of template
                            management.
                        </p>

                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Open Template Management">
                                <p>
                                    Switch the sidebar to <strong>Administration</strong> and open <strong>Landing Pages</strong>.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Clone Copy Template">
                                <p>
                                    Click <strong>"New Template"</strong> and enter a unique name. The new template starts as an exact copy of the
                                    selected Resource or IGSN copy template.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Reorder Sections">
                                <p>
                                    Click the edit icon on a template card. Use <strong>drag &amp; drop</strong> to rearrange modules within a column
                                    or move them between the left and right columns. Each template type only offers the modules intended for its
                                    landing pages.
                                </p>
                                <p>
                                    Resource templates provide Resource-specific modules such as Files &amp; Downloads, License &amp; Rights,
                                    Citation, Dates, Contact, Model Description, Related Work, <strong>Abstract</strong>, <strong>Methods</strong>,{' '}
                                    <strong>Technical Information</strong>, <strong>Series Information</strong>, <strong>Table of Contents</strong>,{' '}
                                    <strong>Additional Information</strong>, Creators, Contributors, Funding References, Keywords, Metadata Download,
                                    Location / Map, and <strong>Usage</strong>. Every Resource module can be placed in either column or in{' '}
                                    <strong>Hidden cards</strong>. On Resource landing pages, the metadata modules assigned to the same column still
                                    render together inside one shared card; <strong>Location / Map</strong> and <strong>Usage</strong> remain separate
                                    cards at their selected positions.
                                </p>
                                <p>
                                    For IGSN landing pages, each module renders in its own card and can be placed in either column or in{' '}
                                    <strong>Hidden cards</strong>. Visible cards also have a Hide action, while hidden cards can be restored directly
                                    to either column without dragging. IGSN modules include <strong>General</strong> (Project, Campaign, Type, Name,
                                    IGSN, Parent IGSN, Purpose, Release Date), <strong>Sample Family</strong> (the complete locally known hierarchy
                                    from the highest ancestor to all descendants, with links to published family members),{' '}
                                    <strong>Acquisition</strong> (Material, material-specific Classification, Description groups, Geological Age and
                                    Age Range, Geological Unit, Minimum/Maximum Depth, Depth Scale, Sizes, Launch Platform, Launch Type, and
                                    Navigation Type), and <strong>Repositories</strong> (current and original repository, their protected contact
                                    actions, and sample access), plus <strong>Sample Image</strong>. In every community, <strong>Acquisition</strong>{' '}
                                    initially includes Collection Method and Description, Total Length, Comments, Platform Type, Platform Name and
                                    Description, Operator, Funding Agency, Chief Scientist, Sampling Date, and Start/End Date. Collection Date
                                    Precision is not displayed. Sample Image displays the locally managed or approved external legacy photo and may be
                                    positioned like any other IGSN module. Drilling and Sample Image start in Hidden cards on new IGSN templates.
                                    Draft family members remain visible without a link.
                                </p>
                                <p>
                                    Each visible IGSN metadata field shows <strong>N/A</strong> when its value is missing, even after you move it to
                                    another card. A custom template can leave these fields out instead, see step 4. Cards with no assigned fields stay
                                    hidden. <strong>Description groups</strong> shows general CSV descriptions on separate lines under{' '}
                                    <strong>Description</strong>, followed by any structured groups. <strong>Collection Method Description</strong>{' '}
                                    displays each item in a semicolon-separated list of key-value pairs on its own line. Use <code>\;</code> for a
                                    literal semicolon.
                                </p>
                                <p>
                                    Sample Family uses the same hierarchy as the IGSN list. ERNIE recognizes a child’s <code>IsPartOf</code> or a
                                    parent’s <code>HasPart</code> when it identifies a unique local sample. Samples with the same parent are listed by
                                    depth, or by name if they have no depth. The card stays hidden for a single sample.
                                </p>
                                <p>
                                    Sample Family initially opens only the ancestors needed to reach the current sample. The sample name and IGSN
                                    appear below the <strong>Current sample</strong> badge. Use each parent's chevron to expand or collapse that
                                    branch, and drag or operate the keyboard-accessible lower resize handle to change the tree height for the current
                                    page view. The height is not saved. Citation cards and the Hero always display and copy the complete{' '}
                                    <code>https://doi.org/...</code> identifier; compact IGSN handles remain in sample-specific metadata and family
                                    links.
                                </p>
                                <p>
                                    IGSNs use separate <strong>Location</strong> and <strong>Map</strong> cards. Location contains latitude and
                                    longitude, bounding coordinates, coordinate system, elevation, location type and name, Location Description,
                                    Locality Description, country, province, county, and city. Map renders one coordinate pair as a point, two pairs
                                    as a box, and three or more pairs as a polygon; its automatic overview stops at zoom level 2 before visitors zoom
                                    further themselves.
                                </p>
                                <p>
                                    Described map geometries and line waypoints also open the coverage description in a popup. Location Description
                                    and Locality Description remain in the separate Location card. See{' '}
                                    <a href="/docs?tab=datasets&section=landing-pages">Reading Coverage Descriptions on the Map</a> in the Landing
                                    Pages section for mouse and keyboard instructions.
                                </p>
                                <p>
                                    The built-in IGSN layout starts with General, Sample Family, Repositories, Map, Related Work, Download Metadata,
                                    Dates, and Cite This Resource on the left. Version Notice, Contributors, Authors, Location, Acquisition, and
                                    Funding References form the right column. Version Notice can move between the columns but cannot be hidden.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={4} title="Configure Visibility (Optional)">
                                <p>
                                    For a custom DOI or IGSN template, move a module to <strong>Hidden cards</strong> to omit it from every landing
                                    page using that template. Use <strong>Hide</strong> on a visible module or the left/right arrow buttons on a
                                    hidden module to restore it without dragging. The IGSN Version Notice cannot be hidden.
                                </p>
                                <p>
                                    The <strong>Usage</strong> module starts visible on DOI and IGSN templates. Hiding Usage changes its presentation
                                    only; collection continues while COUNTER is active. Public Usage always shows unique regular usage, regardless of
                                    the dashboard filters.
                                </p>
                                <p>
                                    Admins and Group Leaders can edit a clone under <strong>Cards &amp; titles</strong>. Use the pencil to rename a
                                    heading or reset it to its original text. You can rename individual headings inside a shared card, including
                                    Contributors. System notices keep their original wording. Built-in copy templates only allow display limits and
                                    community assignments.
                                </p>
                                <p>
                                    In an IGSN clone, open <strong>Metadata fields</strong> to reorder fields within or between General, Acquisition,
                                    Repositories, Location, IGSN Methods and Drilling. Drag a field or use its arrows to choose a destination and
                                    position. For example, move Purpose from General to position 3 in Acquisition, after Classification. A hidden card
                                    can supply fields. Show it under Cards &amp; titles before using it as a destination. Drilling starts empty. To
                                    display drilling details separately, show Drilling and move the relevant fields there. Use Undo to reverse the
                                    last move or Reset field layout to restore the default order. Save Changes applies all tabs to the clone.
                                </p>
                                <p>
                                    Turn off <strong>Show N/A for missing values</strong> on the same tab to leave out IGSN metadata fields without a
                                    value. A card disappears if none of its fields has a value. The switch applies to every landing page using this
                                    template and is on by default. The built-in <strong>Templates IGSN</strong> always shows N/A.
                                </p>
                                <p>
                                    On the <strong>Visibility</strong> tab, use <strong>Dates visibility</strong> and{' '}
                                    <strong>Related Work visibility</strong> to choose which metadata types appear. A checked type is shown on landing
                                    pages using this template; clear its checkbox to hide it. New templates show every type by default, and{' '}
                                    <strong>Show all</strong> or <strong>Hide all</strong> updates a complete group at once.
                                </p>
                                <p>
                                    ERNIE lists active and globally inactive vocabulary types. Inactive types are marked{' '}
                                    <strong>Globally inactive</strong>, but remain configurable and are not hidden automatically by that status.
                                </p>
                                <p>
                                    Date Type selections affect only the <strong>Dates</strong> module. IGSN dates in <strong>General</strong> and{' '}
                                    <strong>Acquisition</strong>, such as Release Date and Start/End Date, remain independent. Relation Type
                                    selections affect the complete <strong>Related Work</strong> module, including inline citations and the Relation
                                    Browser, but do not change <strong>Model Description</strong> or its supplement relations.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={5} title="Upload Custom Logo (Optional)">
                                <p>
                                    Click the image icon on a template card to upload a custom header logo. New and replacement logos must use an
                                    exact 9:1 aspect ratio and measure between 1080 × 120 and 2700 × 300 px; the recommended size is 1800 × 200 px.
                                    Accepted formats are PNG, JPG/JPEG, and WebP, with a maximum file size of 2 MB. The logo replaces the default GFZ
                                    logo on landing pages using this template.
                                </p>
                                <p>
                                    Existing custom logos with older proportions remain supported until they are replaced. ERNIE marks them as legacy
                                    in template management and displays them proportionally without cropping or distortion. Any replacement must meet
                                    the new 9:1 requirements.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={6} title="Use in Landing Pages">
                                <p>
                                    Assign Resource or IGSN templates to communities in template management. In the landing-page setup modal, choose{' '}
                                    <strong>Use automatic template</strong> to inherit the assignment from the matching slot, or select an explicit
                                    compatible template to override it. Selecting a community moves only the matching Resource or IGSN assignment;
                                    clearing it from a custom template restores the matching copy template automatically.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
                            <p className="text-sm text-amber-900 dark:text-amber-100">
                                <strong>Note:</strong> Built-in copy templates only allow display-limit and community-assignment changes and cannot be
                                deleted. Clone one to customize its layout or Hidden cards. A custom template cannot be deleted while a landing page
                                uses it explicitly or a community inherits it. In that case, the delete dialog lists the IGSNs or DOIs of up to 50
                                landing pages that use the template, with a link to each entry in the IGSN or Resource list where you can choose a
                                different template, and a <strong>Copy IDs</strong> button for the listed identifiers. It also names the communities
                                that inherit the template.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'doi-registration',
                capability: 'registerDoi',
                title: 'DOI Registration',
                icon: Link2,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Registering DOIs</h3>
                        <p>
                            Once a landing page is configured, you can register a DOI through DataCite. Data embargoes require an internal landing
                            page but do not delay metadata publication or DOI registration. Beginner users follow the same workflow, but ERNIE forces
                            their requests to the DataCite test API.
                        </p>
                        <p>
                            In the Data Editor, <strong>Register</strong> and <strong>Update Metadata</strong> first run local completeness checks and
                            then show a confirmation dialog. Nothing is saved for that action and nothing is sent to DataCite until you confirm. If
                            registration still needs a landing page, ERNIE saves the validated resource, opens landing-page setup, and resumes the
                            confirmed registration only after setup succeeds.
                        </p>
                        <p>
                            If DataCite is temporarily busy or another update of the DOI is still in progress (503), your successfully saved metadata
                            remains in ERNIE, but the external update is unconfirmed. Wait briefly, then retry the action. If a newer DOI update
                            superseded your request (409), reload the resource, review the latest saved metadata, and confirm the update again. Before
                            retrying a registration, check whether the resource already has a DOI.
                        </p>
                        <p>
                            A newly registered DOI shows a five-second success celebration with the total number of canonically published Resources
                            and IGSNs in ERNIE. Draft, curation, and review records are excluded. Metadata updates use a normal success message
                            without the celebration.
                        </p>

                        <h4>Editing the Resource DOI</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>In a new, unsaved resource, the DOI can be entered for the first time as part of creating the record.</li>
                            <li>
                                For saved resources in Draft, Curation, or Review, Admins, Group Leaders, and Curators can enter, replace, or remove
                                the DOI. Beginners cannot change the DOI field of a saved resource.
                            </li>
                            <li>
                                A public landing page may be prepared before DOI registration. While the saved resource still has no DOI, Admins,
                                Group Leaders, and Curators can enter its first DOI in the editor.
                            </li>
                            <li>
                                Once a resource has both a DOI and a public landing page, only Admins can change or remove that DOI. Changing it can
                                break existing citations, bookmarks, and public links. Changing or removing a published DOI also invalidates affected
                                OAI-PMH harvest tokens and retains the previous OAI identifier as deleted.
                            </li>
                        </ul>

                        <h4>DOI Duplicate Detection</h4>
                        <p>The system automatically validates DOIs when you enter them and when you save:</p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Shows conflicting resource if DOI exists</li>
                            <li>Suggests the next available DOI</li>
                            <li>One-click copy or accept suggested DOI</li>
                            <li>Save is blocked until the DOI conflict is resolved</li>
                        </ul>
                        <p>
                            When you enter a DOI that no Resource in ERNIE uses, ERNIE also asks doi.org whether it is already registered. "DOI is
                            available" appears only if it is not. A warning below the field tells you if the DOI is already registered, or if doi.org
                            could not be reached. You can still save, for example to add a dataset that was published before.
                        </p>

                        <h4>ORCID Pre-flight Validation</h4>
                        <p>
                            Both when publishing a DOI <em>and</em> when updating metadata for a registered DOI, ERNIE performs a final ORCID
                            pre-flight check for every creator and contributor attached to the resource before metadata is written to DataCite:
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Hard block</strong> – If an ORCID is malformed, has an invalid checksum, or is reported as "not found" by
                                orcid.org, registration <em>and</em> metadata updates are refused with a 422 response listing each offending person.
                                You must correct the identifier in the editor before retrying.
                            </li>
                            <li>
                                <strong>Warning (override possible)</strong> – If the ORCID service is temporarily unreachable (network error,
                                timeout, API error), the registration modal shows a warning with two options: <strong>"Retry verification"</strong>{' '}
                                re-runs the pre-flight against orcid.org (use this when the service may have recovered), and{' '}
                                <strong>"Publish despite ORCID warning"</strong> (labeled <strong>"Update anyway"</strong> when updating an existing
                                DOI) submits with an override flag. On the override attempt the throttled orcid.org call is skipped entirely – only
                                the offline format + checksum gates still run, and registration (or metadata update) proceeds regardless of the
                                earlier transient warning. Hard blockers (malformed / checksum / not found) are never overridden this way.
                            </li>
                            <li>
                                <strong>Success</strong> – On the first successful pre-flight, the person record is stamped with an internal{' '}
                                <code>orcid_verified_at</code> timestamp for auditing purposes. The timestamp records the <em>first</em> confirmation
                                by orcid.org and is intentionally not refreshed on subsequent registrations, so the audit trail of the original
                                verification is preserved. The editor itself still marks identifiers as verified via an offline format + checksum
                                check when a resource is loaded; the stored timestamp is not yet consumed to skip future preflight checks.
                            </li>
                        </ul>
                        <p className="mt-2 text-sm text-muted-foreground">
                            Note: Opening an existing resource in the editor no longer triggers ORCID validation for stored authors. The network check
                            only runs when you actively edit an ORCID / name field or when you confirm <strong>Publish DOI and landing page</strong>{' '}
                            or <strong>Update metadata</strong>.
                        </p>

                        <h4>Test vs Production</h4>
                        <p>
                            DOI registration uses the DataCite mode resolved for your account. Current mode:{' '}
                            <strong>{dataCite.currentMode === 'test' ? 'Test' : 'Production'}</strong>.
                        </p>
                        <p>
                            A new DOI is minted by DataCite from the selected prefix plus a generated suffix. For example, selecting prefix{' '}
                            <code>
                                {dataCite.currentMode === 'test'
                                    ? (dataCite.testPrefixes[0] ?? '10.xxxxx')
                                    : (dataCite.productionPrefixes[0] ?? '10.xxxxx')}
                            </code>{' '}
                            produces a DOI in that prefix namespace.
                        </p>
                        <div className="mt-2 space-y-2">
                            <div className="rounded-lg border bg-card p-4">
                                <h5 className="font-semibold">Test Mode</h5>
                                <p className="text-sm text-muted-foreground">
                                    For practice and Beginner training. Test DOI registrations are sent to{' '}
                                    <code>{dataCite.testEndpoint || NOT_CONFIGURED_LABEL}</code>.
                                </p>
                                <p className="mt-2 text-sm text-muted-foreground">
                                    Test prefixes: <code>{formatConfiguredList(dataCite.testPrefixes)}</code>
                                </p>
                            </div>
                            <div className="rounded-lg border bg-card p-4">
                                <h5 className="font-semibold">Production Mode</h5>
                                <p className="text-sm text-muted-foreground">
                                    For real publications. Production DOI registrations are sent to{' '}
                                    <code>{dataCite.productionEndpoint || NOT_CONFIGURED_LABEL}</code> and create permanent public identifiers.
                                </p>
                                <p className="mt-2 text-sm text-muted-foreground">
                                    Production prefixes: <code>{formatConfiguredList(dataCite.productionPrefixes)}</code>
                                </p>
                                {userRole === 'beginner' && (
                                    <p className="mt-2 text-sm text-amber-600 dark:text-amber-400">
                                        <strong>Note:</strong> Beginners always register through the DataCite test API, even when production mode is
                                        enabled globally.
                                    </p>
                                )}
                                {dataCite.isTestModeForcedForUser && (
                                    <p className="mt-2 text-sm text-amber-600 dark:text-amber-400">
                                        ERNIE is currently forcing test mode for your account because Beginner users cannot mint production DOIs.
                                    </p>
                                )}
                            </div>
                        </div>
                    </>
                ),
            },
            {
                id: 'datacite-landing-page-url-migration',
                capability: 'updateDataCiteUrls',
                title: 'DataCite Landing-Page URL Migration',
                icon: Link2,
                minRole: 'admin',
                content: (
                    <>
                        <h3>Updating DataCite URLs after an ERNIE Domain Move</h3>
                        <p>
                            Administrators can update the landing-page URLs of identifiers already managed by ERNIE after the canonical{' '}
                            <code>APP_URL</code> changes. The action is available on both <code>/resources</code> and <code>/igsns</code>. Resources
                            with external landing pages are always excluded; DataCite is never searched for additional identifiers.
                        </p>

                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Preview the migration">
                                <p>
                                    Select <strong>Update DataCite landing-page URLs</strong>. ERNIE shows the eligible local count, DataCite
                                    environment, canonical target base, and the first ten current/new URL comparisons. Do not continue if the
                                    environment, target, candidate count, or sample URLs are unexpected.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Start after confirmation">
                                <p>
                                    Confirm the preview to create a persistent background run. Every record is checked again before DataCite is
                                    contacted, and only its landing-page URL is updated. Closing the dialog or navigating away does not stop the run.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Monitor progress">
                                <p>
                                    Reopen the action to see updated, already-current, skipped, failed, and remaining totals. When the run pauses or
                                    finishes, ERNIE loads every skipped or failed item across all result pages for review.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={4} title="Request cancellation">
                                <p>
                                    Use <strong>Request cancellation</strong> to stop before the next DataCite operation. The current request may
                                    finish first; the audit history and completed item results remain available.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={5} title="Resume a paused or cancelled run">
                                <p>
                                    Resolve the reported configuration, authentication, queue, or rate-limit cause, then select{' '}
                                    <strong>Resume</strong>. ERNIE continues from the remaining safe item state without repeating completed updates.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={6} title="Retry failed items">
                                <p>
                                    After reviewing every failure and confirming that its cause was transient, select <strong>Retry failed</strong>.
                                    Only failed items are re-queued, with a fresh preflight and update retry budget.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
                            <p className="text-sm text-amber-900 dark:text-amber-100">
                                <strong>Production safety:</strong> Start only after DNS, TLS, the new public landing pages, a persistent queue
                                worker, shared cache, and the intended DataCite environment have been verified. Only one migration run can be active
                                at a time.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'bulk-actions',
                title: 'Bulk Actions on Resources',
                icon: FileText,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Selecting and Acting on Multiple Resources</h3>
                        <p>
                            The <code>/resources</code> page supports multi-selection so you can act on several resources at once. Select rows
                            individually with the checkbox in the leftmost column, or use the header checkbox to select all currently visible
                            resources. The bulk actions toolbar sits directly below the filter row and shows how many resources are selected.
                        </p>

                        <h4>Large Lists and Resource Counts</h4>
                        <p>
                            Resource rows load in stable batches, so you can search, filter, sort, and continue through a large repository without
                            waiting for ERNIE to count every matching record first. The exact total is calculated separately and does not block the
                            current results.
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <strong>Counting resources...</strong> means the visible rows are ready while the exact total is still being
                                calculated.
                            </li>
                            <li>
                                <strong>Count unavailable</strong> means only the total calculation failed; the loaded rows and active controls remain
                                usable.
                            </li>
                            <li>
                                Choose <strong>Retry</strong> beside the unavailable count to request it again without clearing the current search,
                                filters, sorting, selection, or loaded results.
                            </li>
                        </ul>

                        <h4>Searching by Title, DOI, or People</h4>
                        <p>
                            The Resources search finds case-insensitive partial matches in DOIs, titles, authors, contributors, institutions, and
                            their stored email addresses. Person names can be entered in either given-name/family-name order and without spaces or
                            punctuation. For example, <code>Hans Peter</code>, <code>Peter Hans</code>, and <code>HansPeter</code> can find the same
                            person; the search does not correct spelling mistakes.
                        </p>
                        <p>
                            A matching row shows the relevant name or email above its DOI. <strong>Author</strong> identifies a creator,{' '}
                            <strong>Contributor</strong> identifies a non-contact contributor role, and <strong>CP</strong> identifies a contact
                            person. Combined labels such as <strong>CP &amp; Author &amp; Contributor</strong> mean the same identity has several
                            roles on that resource. Search continues to combine with all active filters, cursor-based loading, and the separately
                            calculated exact result count.
                        </p>

                        <h4>Filtering by Community</h4>
                        <p>
                            Use the <strong>Community</strong> dropdown to show resources assigned to one community. The dropdown lists only
                            communities assigned to at least one regular resource; communities used exclusively by physical-sample IGSNs and unused
                            communities are omitted. Choose <strong>Without Community</strong> to find resources that still need a community
                            assignment, or <strong>All Communities</strong> to remove the filter. The selected value appears with the other active
                            filter badges and remains applied when you change the sorting or load more results. ERNIE also remembers a selected
                            community or <strong>Without Community</strong> in this browser and restores it the next time you open the unfiltered{' '}
                            <code>/resources</code> page. A community supplied in the URL takes precedence. Choosing <strong>All Communities</strong>{' '}
                            or clearing the community badge or all filters removes the saved selection; other filters remain URL-based and are not
                            stored as this browser preference.
                        </p>

                        <h4>Finding Resources Without an SPDX License</h4>
                        <p>
                            Turn on <strong>Without SPDX License</strong> to show only regular Resources that have a non-empty DOI but no linked SPDX
                            catalog license. ERNIE recognizes a linked license as SPDX when its catalog entry uses the canonical{' '}
                            <code>https://spdx.org/licenses/</code> scheme. Imported or unresolved Rights statements and custom licenses do not count
                            as linked SPDX licenses, so Resources containing only those entries remain visible. A linked SPDX catalog license excludes
                            the Resource even when that catalog entry is inactive. Physical-sample IGSNs and Resources without a DOI are never shown
                            by this filter.
                        </p>
                        <p>
                            The selection appears as a <strong>Without SPDX License</strong> active-filter badge and combines with the current search,
                            Resource Type, Community, Status, Curator, year, and date filters. Turn off the toggle or remove its badge to clear only
                            this filter while keeping the others; <strong>Clear All</strong> removes every active filter. The selection remains
                            applied when you change sorting or load more results, and the displayed exact total uses the same criteria.
                        </p>

                        <p>
                            Click anywhere else on a resource row to open that resource in the Data Editor in a new browser tab. Existing row controls
                            keep their own behavior: the checkbox selects the row, and a clickable published status badge opens and copies the DOI.
                            For Curators, Group Leaders, and Admins, the Review badge additionally opens and copies the tokenized preview URL;
                            Beginners do not receive that link in the Resources list. Whenever exactly one resource is being opened and the browser
                            blocks its editor tab, ERNIE shows a warning so you can allow pop-ups and try again.
                        </p>

                        <h4>Opening an Existing Resource</h4>
                        <p>
                            Before an existing resource becomes editable, its editor tab displays a non-dismissible{' '}
                            <strong>Loading Data Editor</strong> dialog. The percentage reflects completed server preparation and client vocabulary
                            requests rather than an estimated waiting time. Short status messages change every two seconds while the work continues,
                            and the dialog closes automatically as soon as the complete form is ready.
                        </p>
                        <p>
                            If loading fails, use <strong>Try again</strong> to start a fresh attempt or <strong>Go back</strong> to return to the
                            previous page. Loads that remain active for at least 12 seconds are recorded in the application log for diagnosis.
                        </p>

                        <h4>Quick Resource Actions</h4>
                        <p>
                            <strong>Edit</strong> appears in the selection toolbar and opens every selected resource in the Data Editor. When the
                            browser blocks editor tabs, ERNIE shows direct links for the blocked resources.
                            {permissions.manageLandingPages && (
                                <>
                                    {' '}
                                    <strong>Set up landing page</strong> is also shown; it requires exactly one selected resource.
                                </>
                            )}
                        </p>
                        <p>
                            Additional actions available to your role are in the <strong>Actions</strong> menu. The reference above explains their
                            requirements and effects.
                        </p>

                        <h4>Bulk Export (all roles)</h4>
                        <p>
                            Open the <strong>Actions</strong> menu and choose the desired export command to download a single ZIP archive containing
                            the metadata of every selected resource in your chosen format:
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>DataCite JSON</li>
                            <li>DataCite XML</li>
                            <li>DataCite JSON-LD (Linked Data)</li>
                        </ul>
                        <p className="text-sm text-muted-foreground">
                            Limit: up to 100 resources per ZIP. Bulk exports stream the generated payload directly to the browser without running the
                            DataCite Schema {CURRENT_DATACITE_METADATA_SCHEMA_VERSION} validator — use the single-resource export in the editor if you
                            need schema-validated output.
                        </p>

                        {permissions.registerDoi && (
                            <>
                                <h4>Publish one DOI or update selected metadata</h4>
                                <p>
                                    <strong>Publish DOI and landing page</strong> handles exactly one resource with a configured landing page. The
                                    dialog checks DataCite state. Confirmation releases the landing page before publishing the DOI; a preassigned DOI
                                    is preserved. If DataCite fails, the landing page stays public and the pending publication remains visible. Reopen
                                    the action to reconcile an uncertain result without creating a second DOI.
                                </p>
                                <p>
                                    <strong>Update metadata</strong> is available for selected resources that each already have a DOI and a landing
                                    page that is already published. After confirmation, ERNIE verifies registered or findable state in its DataCite
                                    repository before updating each record. DOI visibility remains unchanged. It does not save unsaved editor changes
                                    or mint a new DOI. Some updates may succeed while others fail; review each result. Beginners use the DataCite test
                                    environment for both actions.
                                </p>
                                <p className="text-sm text-muted-foreground">Update limit: up to 25 resources per batch.</p>
                            </>
                        )}

                        {permissions.sendReviewLinks && (
                            <>
                                <h4>Send Review Links (Curator and above)</h4>
                                <p>
                                    To share a link yourself, open <strong>Set up landing page</strong> and switch on{' '}
                                    <strong>Resource in review</strong> beside the saved preview URL. Complete and save the required metadata first. A
                                    DOI is optional. The switch saves the status immediately without sending email. Copy the link and send it when
                                    ready.
                                </p>
                                <p>
                                    A resource stays in <strong>Review</strong> when you save changes in the editor. If a required field is missing,
                                    ERNIE shows <strong>Draft</strong> until the field is complete again. To set a resource back to Draft because
                                    something still needs work, turn the switch off. It then stays in Draft, also after <strong>Validate</strong>,
                                    until you turn the switch on again. For IGSNs, turning the switch off restores the status that follows from the
                                    registration.
                                </p>
                                <p>
                                    Open the <strong>Actions</strong> menu and choose <strong>Send review link</strong> to invite contributors to
                                    review resources before publication. This is the normal invitation workflow and does not tell recipients that a
                                    previous link has changed. The action is available only when every selected resource has the{' '}
                                    <strong>Review</strong> status and a usable preview link. A mixed selection containing a draft, curation, or
                                    published resource is rejected before any email is queued.
                                </p>
                                <p>
                                    Choose <strong>Notify changed review link</strong> only for contacts who already received a review link that
                                    became invalid during the server migration. This separate action sends the migration notice, identifies the old
                                    link as invalid, and supplies the current replacement link. Its confirmation dialog repeats this restriction
                                    before any email is queued.
                                </p>
                                <p>
                                    After confirmation, every resource contributor with the <strong>ContactPerson</strong> role and a valid email
                                    address receives one separate email per selected resource, using either the invitation or migration notice
                                    selected above. Duplicate addresses within the same resource are contacted only once. Creator contact flags and
                                    contributors without the ContactPerson role are not used. The GFZ Data Services contact address is included as Cc
                                    and Reply-To on every message.
                                </p>
                                <p>
                                    Missing or invalid ContactPerson addresses are skipped. If a resource has no valid recipient, that resource is
                                    reported as failed while eligible recipients and other resources continue to be processed. The result notification
                                    distinguishes fully queued batches from partial results and reports queued messages, skipped recipients, and
                                    resources without a queued email.
                                </p>
                                <p className="text-sm text-muted-foreground">
                                    Limit: up to 100 resources per batch and up to 10 send requests per user per minute.
                                </p>
                            </>
                        )}

                        {permissions.deleteResources && (
                            <>
                                <h4>Delete Selected Resources</h4>
                                <p>
                                    Use <strong>Delete</strong> from the <strong>Actions</strong> menu to remove selected resources. Curators can
                                    delete draft, curation, and preview resources. Admins and Group Leaders can additionally delete published
                                    resources.
                                </p>
                                <p>
                                    The confirmation dialog groups the current selection into draft, curation, preview, and published resources. You
                                    can choose which deletable groups to submit. Preview resources show an additional warning because their preview
                                    landing pages will be removed with the resource. For Admins and Group Leaders, published resources require an
                                    explicit checkbox that is off by default. Their public landing pages are permanently removed from ERNIE while
                                    DataCite remains unchanged, so the registered DOI URLs subsequently show ERNIE's 404 page. Curators continue to
                                    see published resources as protected.
                                </p>
                            </>
                        )}

                        <h4>First Saved and Updated</h4>
                        <p>
                            <strong>First saved</strong> shows when a resource was saved in ERNIE for the first time, for imported resources the day
                            of the import. <strong>Updated</strong> shows when it was last changed in ERNIE. You can sort and filter by both dates.
                            The dates Created and Updated from the metadata of a resource are not shown in the list.
                        </p>

                        <h4>Resizable Columns</h4>
                        <p>
                            On tablet and desktop screens, drag the resize handle at the right edge of a column header to adjust the Resources table
                            to your available screen width. Focus a handle with the keyboard and use Arrow Left or Arrow Right for fine adjustments,
                            Shift plus Arrow Left or Arrow Right for larger steps, Home for the minimum width, and End for the maximum width. ERNIE
                            saves your column widths in this browser, and the reset button above the table restores the defaults.
                        </p>
                        <p>
                            Long values are shortened with an ellipsis when a column becomes narrow. Hover over a shortened value to see the complete
                            text in a tooltip.
                        </p>

                        <h4>Responsive Layout</h4>
                        <p>
                            On smaller screens, less critical sub-rows (Resource Type, Curator) and the First saved/Updated column are hidden so the
                            essential columns (Title, Author/Year, Status, Actions) remain readable without horizontal scrolling.
                        </p>
                    </>
                ),
            },
            {
                id: 'json-export',
                title: 'JSON Export',
                icon: FileText,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Exporting Metadata</h3>
                        <p>
                            From <code>/resources</code>, export any dataset's metadata as DataCite JSON.
                        </p>
                        <p>
                            On the Resources page, open <strong>DataCite profile</strong> and choose <strong>4.7 (XSD profile)</strong> for XML, JSON
                            and JSON-LD downloads that preserve the DataCite XML structure, including batch exports. The selector starts at{' '}
                            <strong>Default</strong>. In the editor, choose the profile before uploading a complete XML record. Read the field guides
                            for DataCite 4.7 JSON (XSD profile) and DataCite 4.7 JSON-LD (XSD profile) for the field mapping and the official full
                            example. <a href="/schemas/datacite/4.7/v2/docs">Read the XSD profile guides</a>.
                        </p>
                        <p>
                            Single and batch IGSN downloads include a local parent identifier only if the parent sample is public and its landing page
                            is published. This also applies to parent links in imported DataCite files.
                        </p>

                        <h4>Export Process</h4>
                        <p>Click the JSON export button (file icon) on any resource row.</p>

                        <h4>Automatic Validation</h4>
                        <p>All exports are validated against DataCite Metadata Schema {CURRENT_DATACITE_METADATA_SCHEMA_VERSION}:</p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Schema violations are shown in an error modal</li>
                            <li>Each issue includes JSON path and description</li>
                            <li>Fix issues before submitting to DataCite</li>
                        </ul>
                    </>
                ),
            },
            {
                id: 'jsonld-export',
                title: 'JSON-LD Export',
                icon: Braces,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>JSON-LD (Linked Data) Export</h3>
                        <p>
                            Export metadata using <strong>ERNIE&apos;s DataCite 4.7 JSON-LD profile</strong> from the <code>/resources</code> page or
                            from GFZ landing pages.
                        </p>

                        <h4>From the Resources List</h4>
                        <p>
                            Click the JSON-LD export button (braces icon) on any resource row to download the metadata in DataCite Linked Data format
                            (<code>.jsonld</code>).
                        </p>

                        <h4>From Landing Pages</h4>
                        <p>
                            Published landing pages include a JSON-LD download button in the &ldquo;Download Metadata&rdquo; section. Additionally,
                            Schema.org Dataset metadata is automatically embedded in the page for search engine discoverability.
                        </p>

                        <h4>What is JSON-LD?</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>A W3C standard for linked data on the web</li>
                            <li>Uses ERNIE&apos;s versioned DataCite 4.7 profile with a public JSON-LD 1.1 context</li>
                            <li>Machine-readable semantic metadata for interoperability</li>
                            <li>Embedded Schema.org follows the applicable ESIP Science-on-Schema.org v1.3.2 recommendations</li>
                        </ul>

                        <h4>Importing JSON-LD Files</h4>
                        <p>
                            Uploads accept these <code>@context</code> references when the file also follows ERNIE&apos;s DataCite structure:
                        </p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                This ERNIE installation&apos;s versioned context at <code>/metadata/contexts/datacite-4.7-v1.jsonld</code>, referenced
                                in its JSON-LD downloads
                            </li>
                            <li>A compatible context mirror configured by the administrator</li>
                            <li>
                                The legacy ERNIE context <code>https://schema.stage.datacite.org/linked-data/context/fullcontext.jsonld</code>, also
                                used by JSON-LD files saved in ELMO
                            </li>
                            <li>
                                The legacy ERNIE context <code>https://schema.datacite.org/meta/kernel-4.7/doc/jsonldcontext.jsonld</code>
                            </li>
                        </ul>
                        <p>
                            Schema.org JSON-LD, null, unrecognized or inline contexts, and <code>@graph</code> documents produce an upload error (HTTP
                            422) before a draft is created. Use an ERNIE JSON-LD export or DataCite JSON/XML for import. The legacy context URLs are
                            recognized offline and are not used for new downloads. Ordinary DataCite JSON files must omit <code>@context</code>. The
                            versioned context is publicly accessible without signing in and its responses set no cookies.
                        </p>
                        <p>
                            JSON-LD with a legacy context is derived from DataCite XML. Empty elements in such files, for example an identifier
                            without a DOI in a new ELMO dataset, are ignored like empty elements in an XML upload. Elements that still carry an
                            identifier, such as an affiliation with a ROR ID but no name, are rejected. A rejected JSON-LD file produces an upload
                            error that names the reason.
                        </p>
                        <p>
                            If the file includes <code>@id</code>, it must contain a valid DOI, either as a bare DOI or an HTTP(S) resolver URL at{' '}
                            <code>doi.org</code> or <code>dx.doi.org</code>. Invalid IDs produce an upload error (HTTP 422) before a draft is created.
                            For a draft without a DOI, omit <code>@id</code>.
                        </p>
                        <p>
                            If both <code>@id</code> and a DOI <code>identifier</code> are present, they must identify the same DOI. Resolver URLs and
                            differences in letter casing are treated as equivalent. Conflicting DOI values produce an upload error (HTTP 422) before a
                            draft is created.
                        </p>
                        <p>
                            Supply <code>identifier</code> as an object with <code>value</code> and optional <code>attrs</code>, for example{' '}
                            <code>{'{"value":"10.5880/example","attrs":{"identifierType":"DOI"}}'}</code>. Plain strings and null identifiers are
                            rejected. For a draft without a DOI, omit <code>identifier</code> and <code>@id</code>.
                        </p>
                        <p>
                            Literal value objects must include a non-null scalar <code>value</code>. Omit optional fields and attributes instead of
                            setting them to <code>null</code>, including nested metadata. Missing literal values and null scalar fields or attributes
                            produce an upload error (HTTP 422) before a draft is created. Zero values and valid empty strings remain accepted.
                        </p>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Tip:</strong> You can download stored metadata as JSON-LD before running DOI registration validation.
                            </p>
                        </div>
                    </>
                ),
            },
        ],
        [userRole, editorSettings, dataCite, editorActions, resourceActions, permissions, pathPrefix, publicCommunitiesEnabled],
    );

    // ===========================================
    // TAB 3: Physical Samples (IGSN) Sections
    // ===========================================
    const physicalSamplesSections: DocSection[] = useMemo(
        () => [
            {
                id: 'igsn-overview',
                title: 'Overview',
                icon: HelpCircle,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>What is IGSN?</h3>
                        <p>
                            IGSN (International Generic Sample Number) is a unique, persistent identifier for physical samples in research – such as
                            rock cores, sediment samples, water samples, and biological specimens.
                        </p>

                        <h4>Key Differences from DOIs</h4>
                        <div className="mt-2 space-y-2">
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">DOI (Datasets)</h5>
                                <p className="text-sm text-muted-foreground">For digital research data and publications</p>
                            </div>
                            <div className="rounded-lg border bg-card p-3">
                                <h5 className="text-sm font-semibold">IGSN (Physical Samples)</h5>
                                <p className="text-sm text-muted-foreground">For physical objects that can be sampled or collected</p>
                            </div>
                        </div>

                        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950">
                            <p className="text-sm text-blue-900 dark:text-blue-100">
                                <strong>Note:</strong> IGSNs are managed separately from datasets. They appear only on the <code>/igsns</code> page.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'igsn-repository-contacts',
                title: 'Repository Contacts',
                icon: Users,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Contacting an IGSN Repository</h3>
                        <p>
                            On an IGSN landing page, select the envelope button next to a repository contact to open its protected contact form. Hover
                            over the button or focus it with the keyboard to see <strong>Contact current repository</strong> or{' '}
                            <strong>Contact original repository</strong>. Enter your name, reply address, and message. You can also request a copy.
                        </p>
                        <p>
                            ERNIE keeps the repository email address on the server and never exposes it in the page or sends it from the browser. An
                            action is shown only when the corresponding metadata contains a complete, valid email address. If an archive has only a
                            label or malformed contact metadata, its information can still be displayed without an active contact button.
                        </p>
                    </>
                ),
            },
            {
                id: 'igsn-csv-format',
                title: 'CSV File Format',
                icon: FileText,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>IGSN CSV Format</h3>
                        <p>
                            IGSN data must be provided in a <strong>pipe-delimited CSV file</strong> (using <code>|</code> as separator).
                        </p>

                        <h4>Required Columns</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <code>igsn</code> – Unique IGSN identifier. Use letters without accents, digits, dots, hyphens and underscores, or a
                                complete DOI such as <code>10.60510/ABC123</code> without <code>https://doi.org/</code>.
                            </li>
                            <li>
                                <code>name</code> – Sample name
                            </li>
                        </ul>

                        <h4>Optional Columns</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>
                                <code>title</code> – Full title for the record. If the column is absent, ERNIE uses the sample name as the title.
                            </li>
                            <li>
                                <code>sample_type</code> – Type (e.g., Borehole, Core)
                            </li>
                            <li>
                                <code>material</code> – Material type (e.g., Sediment, Rock)
                            </li>
                            <li>
                                <code>classification</code> – Material classification. For <code>Biology</code>, ERNIE also accepts published plant
                                names, synonyms and genus identifications such as <code>Alnus sp.</code> from the World Flora Online Plant List. When
                                a name matches several taxa, the Import Hub flags the row for review.
                                <p>
                                    Rock classifications have levels, such as <code>Metamorphic&gt;Granulite</code>. ERNIE also accepts a hyphen
                                    between the levels. It saves <code>Metamorphic-Granulite</code> as <code>Metamorphic&gt;Granulite</code>, but the
                                    DataCite subject keeps the spelling from the file.
                                </p>
                            </li>
                            <li>
                                <code>sample_purpose</code> – Text describing the purpose of the sample.
                            </li>
                            <li>
                                <code>collection_end_date</code> records a single collection date when supplied alone. Fill both date fields for an
                                interval and supply only <code>collection_start_date</code> for an ongoing collection. The end date must not be before
                                the start date.
                            </li>
                            <li>
                                <code>latitude</code> / <code>longitude</code> – Coordinates in decimal degrees, from -90 to 90 and from -180 to 180.
                            </li>
                            <li>
                                <code>country</code>, <code>province</code>, <code>county</code> and <code>city</code> – Shown as separate location
                                fields on the landing page.
                            </li>
                            <li>
                                <code>depth_min</code> / <code>depth_max</code> – Depth range. The maximum depth must not be lower than the minimum
                                depth.
                            </li>
                            <li>
                                <code>collector</code> – Name of the person or organization that collected the sample. Supply <code>givenName</code>{' '}
                                and <code>familyName</code> if known. Curators can review an unresolved collector type in the IGSN list before
                                exporting Core XML.
                            </li>
                            <li>
                                <code>contributor</code> / <code>contributorType</code> – Names and their DataCite roles, such as{' '}
                                <code>ProjectLeader</code>. ERNIE saves an unknown role as <code>Other</code>, and the Import Hub shows a warning with
                                the original role.
                            </li>
                            <li>
                                <code>parent_igsn</code> – Identifier of the parent sample. Use the complete DOI when it is available. If the parent
                                is neither in ERNIE nor in the file, the sample is still imported and the Import Hub shows a warning.
                            </li>
                        </ul>

                        <h4>Multi-Value Fields</h4>
                        <p>
                            Use a semicolon (<code>;</code>) to separate values in multi-value fields, including <code>material</code> and{' '}
                            <code>classification</code>. The <code>size</code> and <code>size_unit</code> entries are paired by position.
                        </p>

                        <h4>DataCite Mapping for IGSNs</h4>
                        <p>
                            ERNIE keeps existing subjects and appends each <code>material</code> and <code>classification</code> value as a separate
                            DataCite subject tagged <code>en</code>, with materials first. For example, <code>Rock</code> and{' '}
                            <code>Igneous; Metamorphic</code> add three subjects. ERNIE skips identical additions and keeps subjects with different
                            languages or vocabulary attributes.
                        </p>
                        <p>
                            When the original CSV mapping is available, ERNIE preserves the spelling and order within each field. For a supported ODM2
                            material URL, it uses the material name as the subject label and keeps the original URL as its value URI. For all other
                            IGSNs, including earlier imports, ERNIE uses the stored material and classifications.
                        </p>
                        <p>
                            For distinct materials such as <code>Rock; Sediment</code>, the export lists both subjects and ERNIE leaves the single
                            Material field empty. If a classification matches multiple material vocabularies, ERNIE keeps the submitted text and the
                            Import Hub shows a row warning for review. An unsupported material or a classification outside all applicable controlled
                            vocabularies causes a row error.
                        </p>
                        <p>
                            For CSV imports, including earlier ones, ERNIE exports <code>sample_purpose</code> as a separate DataCite{' '}
                            <code>Other</code> description tagged <code>en</code>, for example <code>Sample Purpose: Thin-section analysis</code>.
                            Blank values and the placeholders <code>N/A</code>, <code>Not Applicable</code> and <code>NotApplicable</code> are skipped
                            for these subjects and descriptions.
                        </p>
                        <p>
                            Start a new registration preview or export to see these values without importing the CSV again. For registered IGSNs,
                            choose <strong>Update Metadata at DataCite</strong> to send the changes.
                        </p>
                        <h4>Core section descriptions</h4>
                        <p>
                            For new CSV imports, ERNIE applies these rules only when <code>sample_type</code> is <code>Core Section</code> or{' '}
                            <code>Core Sections</code>. Capitalization and surrounding spaces do not matter. Put general descriptions in{' '}
                            <code>description</code>. The landing page shows these entries together above any lithological sections. Each entry
                            becomes an English DataCite <code>Other</code> description. Other fields such as the collection method and sample purpose
                            keep their usual mappings.
                        </p>
                        <p>
                            Numbered columns are optional. Use one per lithological section, starting with <code>description_1</code>. Separate each
                            key from its value with a colon and separate pairs with semicolons, for example{' '}
                            <code>Top Depth within Section [cm]: 0; Color: grey;</code>. Use <code>\;</code> for a literal semicolon. ERNIE skips
                            empty values and keeps zeroes. The landing page groups the fields by section in numerical order, preserving the original
                            labels and units. IGSN Core XML lists each field separately. Lithology stays out of DataCite.
                        </p>
                        <p>
                            If the file has no <code>description</code> header, ERNIE also recognizes the DIVE layout. The single{' '}
                            <code>description_1</code> cell must contain exactly the two keys <code>Curated length</code> and{' '}
                            <code>Core catcher</code>, once each. ERNIE then uses that cell for DataCite and reads lithology from{' '}
                            <code>description_2</code> onwards. Otherwise, all numbered columns contain lithology. An empty cell under an existing{' '}
                            <code>description</code> header stays empty.
                        </p>
                    </>
                ),
            },
            {
                id: 'igsn-upload',
                title: 'Upload Process',
                icon: Upload,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Uploading IGSN Data</h3>

                        <WorkflowSteps>
                            <WorkflowSteps.Step number={1} title="Prepare CSV File">
                                <p>Ensure your file follows the pipe-delimited format with required columns.</p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={2} title="Go to Dashboard">
                                <p>
                                    Navigate to <code>/dashboard</code>.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={3} title="Upload CSV">
                                <p>
                                    Drop your CSV file into the Import Hub. ERNIE detects the file type and validates the entire file before saving
                                    any samples. Once the upload finishes, the import continues even if you leave the Dashboard.
                                </p>
                                <p>
                                    If a row contains an invalid IGSN, a coordinate outside its range or a reversed depth or date range, ERNIE imports
                                    none of the samples and lists every affected row with its column. Correct the file and upload it again.
                                </p>
                                <p>
                                    The Dashboard shows how many rows ERNIE has processed. Once enough rows have been saved, it also shows rows per
                                    minute and the estimated time remaining.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={4} title="Pause and Resume (Optional)">
                                <p>
                                    Choose <strong>Pause import</strong> during validation or saving. ERNIE finishes the current batch of rows before
                                    showing <strong>IGSN import paused</strong>. Previously saved samples remain in the IGSN list.
                                </p>
                                <p>
                                    Return to the Dashboard in the same browser profile with the same ERNIE account. Choose{' '}
                                    <strong>Resume import</strong> before the deadline shown in your local time to continue without uploading the file
                                    again.
                                </p>
                                <p>
                                    Each pause lasts up to seven days. After that, ERNIE removes the uploaded CSV and any unsaved rows during daily
                                    cleanup. To finish an expired import, upload a new CSV containing only the samples that were not saved.
                                </p>
                            </WorkflowSteps.Step>
                            <WorkflowSteps.Step number={5} title="Review Results">
                                <p>
                                    A confirmation shows the number of IGSNs imported. Use <strong>View IGSNs</strong> when you are ready to open the
                                    IGSN list.
                                </p>
                            </WorkflowSteps.Step>
                        </WorkflowSteps>

                        <WorkflowSuccess>Your IGSN data has been imported and is available in the IGSN list.</WorkflowSuccess>

                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
                            <p className="text-sm text-amber-900 dark:text-amber-100">
                                <strong>Validation:</strong> IGSNs must be globally unique. Duplicate IGSNs in the upload will be rejected.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'igsn-list',
                title: 'IGSN List',
                icon: Database,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Viewing Uploaded IGSNs</h3>
                        <p>
                            All uploaded IGSNs are displayed at <code>/igsns</code>:
                        </p>

                        <h4>Table Columns</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>IGSN identifier (links to IGSN resolver)</li>
                            <li>Title</li>
                            <li>Sample Type and Material</li>
                            <li>Collection Date range</li>
                            <li>Workflow status: Draft, Curation, Review, or Published</li>
                        </ul>

                        <h4>Features</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Click column headers to sort</li>
                            <li>Search by IGSN identifier or title</li>
                            <li>
                                Filter by IGSN prefix or workflow status using the dropdown menus — active filters are shown as badges that can be
                                individually removed
                            </li>
                            <li>Export individual IGSNs as DataCite JSON</li>
                            <li>Setup landing pages for IGSNs</li>
                            <li>Assign one or more IGSNs to a community</li>
                            <li>Register or update IGSNs at DataCite. Test mode and Beginner accounts open a local JSON preview.</li>
                        </ul>

                        <h4>Browsing Sample Families</h4>
                        <p>
                            Switch to <strong>Hierarchy</strong> above the table to see top-level and standalone samples. A parent shows the number of
                            its direct children. Open its branch to load children, and use <strong>Load more</strong> for larger branches. Children
                            are listed by depth, or by name if they have no depth. If you sort the table by a column, children follow that column too.
                            ERNIE remembers your chosen view in this browser.
                        </p>
                        <p>
                            With search or filters active, the hierarchy shows matching samples and their available parent paths. Parents added for
                            context may belong to another community or prefix. They are labeled <strong>Context</strong>, and the result count and
                            bulk selection include matching samples only.
                        </p>

                        <h4>Pagination</h4>
                        <p>
                            Choose 10, 100, or 1000 entries using <strong>Rows per page</strong> in List view,{' '}
                            <strong>Top-level samples per page</strong> while browsing the hierarchy, or <strong>Matches per page</strong> while
                            filtering it. New browsers default to 100. ERNIE stores this choice only in the current browser. Changing the page size
                            returns to the first page and keeps the active search, filters, and sorting.
                        </p>
                        <p>
                            The pagination controls show the current page and total page count. Use the arrow buttons to go to the first, previous,
                            next, or last page. On smaller screens, the previous and next buttons remain available while the first and last buttons
                            are hidden.
                        </p>

                        <h4>Filtering by Community</h4>
                        <p>
                            Use the <strong>Community</strong> dropdown to show IGSNs assigned to one Community. The dropdown lists only Communities
                            assigned to at least one IGSN; Communities used only by regular Resources and unused Communities are omitted. Choose{' '}
                            <strong>Without Community</strong> to find imported samples that still require an assignment, then use{' '}
                            <strong>Assign community</strong> in a row or in the toolbar above the selected samples. The Community filter can be
                            combined with search, IGSN prefix, workflow status, sorting, and pagination.
                        </p>
                        <p>
                            ERNIE remembers the selected Community or <strong>Without Community</strong> in this browser and restores it the next time
                            you open the unfiltered <code>/igsns</code> page. A Community supplied in the URL takes precedence. Choosing
                            <strong>All Communities</strong>, removing the Community badge, or clearing all filters removes the saved selection;
                            search, prefix, and status remain URL-based and are not stored.
                        </p>

                        <h4>Bulk Selection</h4>
                        <p>You can select multiple IGSNs at once using the checkboxes:</p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Click the checkbox in each row to select individual IGSNs</li>
                            <li>Use the checkbox in the table header to select the visible, loaded samples on the current page</li>
                            <li>Collapsing a branch clears the selection of its hidden descendants</li>
                            <li>When items are selected, a toolbar appears showing the selection count and available actions</li>
                            <li>The table header remains fixed while scrolling, so actions are always visible</li>
                        </ul>

                        <p>
                            Published means production DataCite lists the DOI as findable and the DOI resolves to this sample’s published landing
                            page. Select Published to open the DOI in a new tab and copy its URL. For a saved draft preview, enable Resource in review
                            in landing page setup. Admins, Group Leaders and Curators can open and copy its Review link, or select up to 100 samples
                            in Review and choose Send review links to invite their ContactPerson contributors.
                        </p>
                        <h4>Bulk Actions for up to 1000 IGSNs</h4>
                        <p>A complete 1000-row page can be selected and processed at once.</p>
                        {userRole === 'admin' && (
                            <p>
                                Administrators can delete the selected IGSNs as one all-or-nothing operation. If any selected record is missing or is
                                not an IGSN, ERNIE leaves the complete selection unchanged.
                            </p>
                        )}
                        <p>
                            CSV imports leave the publication year empty. A successful DataCite registration sets it to the current year. Use{' '}
                            <strong>Update Metadata at DataCite</strong> to correct a registered sample’s metadata and retain its publication year.
                        </p>
                        <p>
                            <strong>Register Selected</strong> starts a persistent background run for new samples and reports how many selected
                            samples were already registered. If additional parent IGSNs need registration, review them and confirm the selection.
                            ERNIE registers each parent before its children, and the limit of 1,000 applies to manually selected samples. If a parent
                            cannot be registered, ERNIE reports the issue before starting the run. You can close the progress dialog, navigate away,
                            or close the browser without stopping the run. In test mode, choose a sample to inspect or copy its DataCite JSON. Closing
                            the finished preview saves the simulation result. A complete imported sample stays in Curation until it enters review or
                            its publication is verified. Use <strong>View registration progress</strong> to reopen a batch or review individual
                            errors.
                        </p>
                        {igsnActions.length > 0 && <DocsActionReference actions={igsnActions} mode={dataCite.currentMode} />}
                    </>
                ),
            },
            {
                id: 'igsn-admin',
                title: 'IGSN Administration',
                icon: Settings,
                minRole: 'admin',
                content: (
                    <>
                        <h3>Bulk Delete</h3>
                        <p>As an administrator, you can delete multiple IGSNs at once:</p>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Select the IGSNs you want to delete using the checkboxes in the list</li>
                            <li>Click the "Delete" button in the bulk actions toolbar</li>
                            <li>Confirm the deletion in the dialog</li>
                        </ul>
                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
                            <p className="text-sm text-amber-900 dark:text-amber-100">
                                <strong>Warning:</strong> Deleting IGSNs is permanent and cannot be undone.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'igsn-export',
                title: 'JSON Export',
                icon: FileText,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>Exporting IGSN Metadata</h3>
                        <p>The JSON download button appears for IGSNs with a confirmed DataCite registration and a valid publication year.</p>

                        <h4>Use Cases</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Archiving metadata locally</li>
                            <li>Manual metadata updates in DataCite</li>
                            <li>Integration with other systems</li>
                        </ul>

                        <div className="mt-4 rounded-lg border border-green-200 bg-green-50 p-4 dark:border-green-900 dark:bg-green-950">
                            <p className="text-sm text-green-900 dark:text-green-100">
                                <strong>Validation:</strong> All exports are validated against DataCite Schema{' '}
                                {CURRENT_DATACITE_METADATA_SCHEMA_VERSION} before download.
                            </p>
                        </div>
                    </>
                ),
            },
            {
                id: 'igsn-jsonld-export',
                title: 'JSON-LD Export',
                icon: Braces,
                minRole: 'beginner',
                content: (
                    <>
                        <h3>JSON-LD (Linked Data) Export for IGSNs</h3>
                        <p>
                            Click the JSON-LD button (braces icon) to download metadata for an IGSN with a confirmed DataCite registration and a valid
                            publication year.
                        </p>

                        <h4>Format Details</h4>
                        <ul className="list-inside list-disc space-y-1">
                            <li>Uses a versioned DataCite JSON-LD context</li>
                            <li>
                                Downloaded as <code>.jsonld</code> file
                            </li>
                            <li>Includes the stored DataCite metadata for the physical sample</li>
                            <li>Validates the generated JSON-LD document before download</li>
                        </ul>
                    </>
                ),
            },
        ],
        [userRole, igsnActions, dataCite.currentMode],
    );

    // ===========================================
    // Filter sections based on role and settings
    // ===========================================
    const filterSections = useCallback(
        (sections: DocSection[]): DocSection[] => {
            return sections.filter((section) => {
                const sectionRoleLevel = roleHierarchy[section.minRole] ?? 1;
                if (sectionRoleLevel > userRoleLevel) return false;
                if (section.capability && !permissions[section.capability]) return false;
                if (section.showIf && !section.showIf(editorSettings)) return false;
                return true;
            });
        },
        [userRoleLevel, editorSettings, permissions],
    );

    const filteredGettingStarted = useMemo(() => filterSections(gettingStartedSections), [filterSections, gettingStartedSections]);
    const filteredDatasets = useMemo(() => filterSections(datasetsSections), [filterSections, datasetsSections]);
    const filteredPhysicalSamples = useMemo(() => filterSections(physicalSamplesSections), [filterSections, physicalSamplesSections]);

    // Get current tab's sections
    const currentSections = useMemo(() => {
        switch (activeTab) {
            case 'getting-started':
                return filteredGettingStarted;
            case 'datasets':
                return filteredDatasets;
            case 'physical-samples':
                return filteredPhysicalSamples;
            default:
                return [];
        }
    }, [activeTab, filteredGettingStarted, filteredDatasets, filteredPhysicalSamples]);

    // Navigation and search share the same permission-filtered section list.
    const sidebarItems: DocsSidebarItem[] = useMemo(() => {
        const actionsBySection = new Map([
            ['editor-actions', editorActions],
            ['resources-actions', resourceActions],
            ['igsn-list', igsnActions],
        ]);
        return currentSections.map((section) => ({
            id: section.id,
            label: section.title,
            icon: section.icon,
            children: actionsBySection.get(section.id)?.map((action) => ({ id: action.id, label: action.label })),
        }));
    }, [currentSections, editorActions, resourceActions, igsnActions]);

    const sectionIds = useMemo(() => sidebarItems.flatMap((item) => [item.id, ...(item.children?.map((child) => child.id) ?? [])]), [sidebarItems]);
    const activeId = useScrollSpy(sectionIds);

    const scrollToAndFocus = useCallback((id: string) => {
        const element = document.getElementById(id);
        if (!element) return;
        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
        const top = element.getBoundingClientRect().top + window.scrollY - SCROLL_TO_SECTION_OFFSET;
        window.scrollTo({ top, behavior: reducedMotion ? 'instant' : 'smooth' });
        const heading = element.matches('h1, h2, h3') ? element : element.querySelector('h2, h3');
        if (heading instanceof HTMLElement) heading.focus({ preventScroll: true });
    }, []);

    const navigateToSection = useCallback(
        (id: string, tab: DocsTabId = activeTab) => {
            window.history.pushState(null, '', `/docs?tab=${tab}&section=${encodeURIComponent(id)}`);
            setActiveTab(tab);
            setNavigationTarget(id);
            if (tab === activeTab) scrollToAndFocus(id);
        },
        [activeTab, scrollToAndFocus],
    );

    const handleTabChange = useCallback((tab: DocsTabId) => {
        window.history.pushState(null, '', `/docs?tab=${tab}`);
        setNavigationTarget(null);
        setActiveTab(tab);
        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
        window.scrollTo({ top: 0, behavior: reducedMotion ? 'instant' : 'smooth' });
    }, []);

    useEffect(() => {
        const handlePopState = () => {
            const params = new URLSearchParams(window.location.search);
            const tab = params.get('tab');
            setActiveTab(tab === 'datasets' || tab === 'physical-samples' ? tab : 'getting-started');
            setNavigationTarget(params.get('section'));
        };
        window.addEventListener('popstate', handlePopState);
        return () => window.removeEventListener('popstate', handlePopState);
    }, []);

    useEffect(() => {
        if (!navigationTarget) return;
        if (!sectionIds.includes(navigationTarget)) {
            const fallback = currentSections[0]?.id;
            if (fallback) {
                window.history.replaceState(null, '', `/docs?tab=${activeTab}&section=${fallback}`);
                setNavigationTarget(fallback);
            }
            return;
        }
        const frame = window.requestAnimationFrame(() => scrollToAndFocus(navigationTarget));
        return () => window.cancelAnimationFrame(frame);
    }, [activeTab, currentSections, navigationTarget, scrollToAndFocus, sectionIds]);

    const searchResults = useMemo(() => {
        const query = searchQuery.trim().toLowerCase();
        if (!query) return [];
        const sections = [
            ...filteredGettingStarted.map((section) => ({
                id: section.id,
                label: section.title,
                tab: 'getting-started' as const,
                text: section.title,
            })),
            ...filteredDatasets.map((section) => ({ id: section.id, label: section.title, tab: 'datasets' as const, text: section.title })),
            ...filteredPhysicalSamples.map((section) => ({
                id: section.id,
                label: section.title,
                tab: 'physical-samples' as const,
                text: section.title,
            })),
            ...visibleActions.map((action) => ({
                id: action.id,
                label: action.label,
                tab: action.area === 'igsns' ? ('physical-samples' as const) : ('datasets' as const),
                text: [action.label, action.requirements, action.onClick, action.afterConfirmation, action.externalEffect].join(' '),
            })),
        ];
        return sections.filter((result) => result.text.toLowerCase().includes(query));
    }, [searchQuery, filteredGettingStarted, filteredDatasets, filteredPhysicalSamples, visibleActions]);

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title="Documentation" />
            <div className="mx-auto w-full max-w-7xl min-w-0 p-6">
                {/* Header */}
                <div className="mb-8">
                    <h1 className="text-3xl font-bold">Documentation</h1>
                    <p className="mt-2 text-muted-foreground">
                        Welcome to the ERNIE documentation. Your role: <strong className="text-foreground">{userRole}</strong>
                    </p>
                </div>

                <div role="search" className="mb-6 max-w-xl">
                    <label htmlFor="docs-search" className="mb-2 block font-medium">
                        Search documentation
                    </label>
                    <Input
                        id="docs-search"
                        type="search"
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        className="bg-background text-foreground"
                        placeholder="Search actions and topics"
                    />
                    {searchQuery.trim() && (
                        <div className="mt-2 rounded-md border bg-card p-3">
                            <p className="text-sm text-muted-foreground" role="status">
                                {searchResults.length} {searchResults.length === 1 ? 'result' : 'results'}
                            </p>
                            {searchResults.length > 0 && (
                                <nav aria-label="Documentation search results" className="mt-2 max-h-64 overflow-y-auto">
                                    <ul className="space-y-1">
                                        {searchResults.map((result) => (
                                            <li key={result.id}>
                                                <a
                                                    href={`/docs?tab=${result.tab}&section=${encodeURIComponent(result.id)}`}
                                                    className="block rounded px-2 py-1.5 text-sm text-primary underline-offset-2 hover:underline focus-visible:outline-2"
                                                    onClick={(event) => {
                                                        event.preventDefault();
                                                        navigateToSection(result.id, result.tab);
                                                        setSearchQuery('');
                                                    }}
                                                >
                                                    {result.label}
                                                </a>
                                            </li>
                                        ))}
                                    </ul>
                                </nav>
                            )}
                        </div>
                    )}
                </div>

                {/* Tabs */}
                <DocsTabs activeTab={activeTab} onTabChange={handleTabChange}>
                    {/* Mobile Sidebar */}
                    <DocsSidebarMobile items={sidebarItems} activeId={activeId} onSectionClick={navigateToSection} />

                    {/* Main Content with Sidebar */}
                    <div className="flex gap-8">
                        {/* Desktop Sidebar */}
                        <DocsSidebar items={sidebarItems} activeId={activeId} onSectionClick={navigateToSection} />

                        {/* Content */}
                        <div id="docs-content" className="min-w-0 flex-1">
                            <div className="space-y-12">
                                {currentSections.map((section) => (
                                    <DocsSection key={section.id} id={section.id} title={section.title} icon={section.icon}>
                                        {section.content}
                                    </DocsSection>
                                ))}
                            </div>
                        </div>
                    </div>
                </DocsTabs>
            </div>
        </AppLayout>
    );
}
