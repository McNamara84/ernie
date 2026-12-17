import { isContactPersonRole } from '@/lib/contributors';

import type { AuthorEntry } from '../fields/author';
import type { ContributorEntry } from '../fields/contributor';

export function hasAuthorName(contributor: ContributorEntry): boolean {
    return (contributor.type === 'person' ? contributor.lastName : contributor.institutionName).trim() !== '';
}

export function willKeepContributorContact(contributor: ContributorEntry): boolean {
    return contributor.type === 'person' && contributor.roles.some(({ value }) => isContactPersonRole(value));
}

export function makeAuthorFromContributor(contributor: ContributorEntry): AuthorEntry {
    const shared = {
        id: contributor.id,
        affiliations: contributor.affiliations,
        affiliationsInput: contributor.affiliationsInput,
        keepSeparateInEditor: true,
    };

    if (contributor.type === 'institution') {
        return {
            ...shared,
            type: 'institution',
            institutionName: contributor.institutionName,
            identifier: contributor.identifier,
            identifierType: contributor.identifierType,
        };
    }

    const isContact = willKeepContributorContact(contributor);
    return {
        ...shared,
        type: 'person',
        firstName: contributor.firstName,
        lastName: contributor.lastName,
        orcid: contributor.orcid,
        orcidVerified: contributor.orcidVerified,
        orcidVerifiedAt: contributor.orcidVerifiedAt,
        isContact,
        email: isContact ? contributor.email : '',
        website: isContact ? contributor.website : '',
    };
}
