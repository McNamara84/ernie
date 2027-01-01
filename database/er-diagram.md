# ERNIE Database ER Diagram

[Download or build the full Mermaid SVG](../docs/local-development.md#database-er-diagrams).

```mermaid
erDiagram
    %% =========================================================================
    %% LOOKUP TABLES (DataCite Controlled Vocabularies)
    %% =========================================================================

    resource_types {
        bigint id PK
        varchar name
        varchar slug UK
        text description "nullable"
        boolean is_active
        boolean is_elmo_active
        boolean is_elmo_msl_active "default true"
        timestamp created_at
        timestamp updated_at
    }

    title_types {
        bigint id PK
        varchar name
        varchar slug UK
        boolean is_active
        boolean is_elmo_active
        boolean is_elmo_msl_active "default true"
        timestamp created_at
        timestamp updated_at
    }

    date_types {
        bigint id PK
        varchar name
        varchar slug UK
        boolean is_active
        boolean is_elmo_active "default true"
        boolean is_elmo_msl_active "default true"
        timestamp created_at
        timestamp updated_at
    }

    description_types {
        bigint id PK
        varchar name
        varchar slug UK
        boolean is_active
        boolean is_elmo_active
        boolean is_elmo_msl_active "default true"
        timestamp created_at
        timestamp updated_at
    }

    contributor_types {
        bigint id PK
        varchar name
        varchar slug UK
        varchar category "20, default: both"
        boolean is_active
        boolean is_elmo_active
        boolean is_elmo_msl_active "default true"
        timestamp created_at
        timestamp updated_at
    }

    identifier_types {
        bigint id PK
        varchar name
        varchar slug UK
        text description "nullable, official DataCite 4.7 definition"
        boolean is_active
        boolean is_elmo_active
        boolean is_elmo_msl_active "default true"
        timestamp created_at
        timestamp updated_at
    }

    identifier_type_patterns {
        bigint id PK
        bigint identifier_type_id FK
        enum type "validation|detection"
        varchar(500) pattern
        boolean is_active
        smallint priority
        timestamp created_at
        timestamp updated_at
    }

    relation_types {
        bigint id PK
        varchar name
        varchar slug UK
        text description "nullable, official DataCite 4.7 definition"
        boolean is_active
        boolean is_elmo_active
        boolean is_elmo_msl_active "default true"
        timestamp created_at
        timestamp updated_at
    }

    funder_identifier_types {
        bigint id PK
        varchar name
        varchar slug UK
        boolean is_active
        timestamp created_at
        timestamp updated_at
    }

    languages {
        bigint id PK
        varchar code UK "ISO 639-1"
        varchar name
        boolean active
        boolean elmo_active
        boolean elmo_msl_active "default true"
        timestamp created_at
        timestamp updated_at
    }

    rights {
        bigint id PK
        varchar identifier UK "SPDX"
        varchar name
        varchar uri
        varchar scheme_uri
        boolean is_active
        boolean is_elmo_active
        boolean is_elmo_msl_active "default true"
        int usage_count
        timestamp created_at
        timestamp updated_at
    }

    publishers {
        bigint id PK
        varchar name UK
        varchar identifier
        varchar identifier_scheme
        varchar scheme_uri
        varchar language
        boolean is_default
        timestamp created_at
        timestamp updated_at
    }

    %% =========================================================================
    %% ENTITY TABLES
    %% =========================================================================

    persons {
        bigint id PK
        varchar family_name
        varchar given_name
        varchar name_identifier UK "ORCID URL"
        varchar name_identifier_scheme
        varchar scheme_uri
        timestamp orcid_verified_at
        timestamp created_at
        timestamp updated_at
    }

    institutions {
        bigint id PK
        varchar name
        varchar name_identifier "ROR URL"
        varchar name_identifier_scheme
        varchar scheme_uri
        timestamp created_at
        timestamp updated_at
    }

    users {
        bigint id PK
        varchar name
        varchar email UK
        timestamp email_verified_at
        varchar pending_email "255, nullable"
        varchar email_change_hash "64, nullable"
        timestamp email_change_expires_at "nullable"
        varchar password
        timestamp password_set_at
        bigint session_revision "unsigned, default: 0"
        varchar remember_token
        varchar font_size_preference "default: regular"
        json curation_accordion_open_items "nullable"
        json assistance_collapsed_assistant_ids "nullable"
        varchar role "default: curator"
        boolean is_active "default: true"
        timestamp deactivated_at
        bigint deactivated_by FK
        timestamp last_seen_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    content_metadata_import_rows {
        uuid id PK "opaque single-use import key"
        bigint_unsigned user_id FK "nullable; MySQL FK index; cascade on user deletion"
        varchar kind "6 chars; format or size"
        json payload "original imported row"
        timestamp expires_at "indexed"
    }
    %% content_metadata_import_rows indexes: primary(id), MySQL FK index(user_id), index(expires_at).
    %% Evidence expires after 24 hours and is consumed in the resource creation transaction.
    %% No created_at/updated_at columns.

    guided_tours {
        bigint id PK
        varchar key
        integer version
        varchar name
        text description "nullable"
        varchar start_route
        json target_roles
        boolean is_active
        boolean auto_assign
        bigint created_by FK "nullable"
        timestamp created_at
        timestamp updated_at
    }
    %% guided_tours indexes: unique(key, version), index(is_active, auto_assign), index(start_route, is_active)

    user_guided_tour_assignments {
        bigint id PK
        bigint user_id FK
        bigint guided_tour_id FK
        varchar status
        varchar assignment_source
        bigint assigned_by FK "nullable"
        timestamp assigned_at "nullable"
        timestamp started_at "nullable"
        timestamp completed_at "nullable"
        timestamp last_triggered_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    password_reset_tokens {
        varchar email PK
        varchar token
        timestamp created_at
        timestamp expires_at "nullable"
    }

    sessions {
        varchar id PK
        bigint user_id "indexed, no FK constraint"
        varchar ip_address "45"
        text user_agent
        longtext payload
        int last_activity
    }

    %% =========================================================================
    %% MAIN RESOURCE TABLE
    %% =========================================================================

    resources {
        bigint id PK
        varchar doi UK "DataCite #1"
        varchar identifier_type
        bigint publisher_id FK
        bigint community_id FK "nullable"
        smallint publication_year "DataCite #5"
        bigint resource_type_id FK "nullable"
        varchar access_level "32, nullable, indexed"
        varchar version "DataCite #15"
        bigint language_id FK
        bigint created_by_user_id FK
        bigint updated_by_user_id FK
        varchar legacy_source "50, nullable"
        bigint legacy_source_id "nullable"
        varchar legacy_source_status "50, nullable"
        timestamp legacy_description_breaks_normalized_at "nullable"
        boolean force_review_status "default false"
        varchar workflow_status_override "20, nullable, indexed"
        timestamp embargo_registration_started_at "nullable"
        varchar embargo_registration_prefix "64, nullable"
        varchar embargo_registration_access_level "32, nullable"
        boolean data_embargo_sync_pending "default false"
        timestamp created_at
        timestamp updated_at
    }

    resource_datacite_sources {
        bigint_unsigned resource_id PK,FK "resources.id, ON DELETE CASCADE"
        varchar(16) revision
        longtext source_xml "retained DataCite XML"
        longtext baseline_xml "last editor projection"
    }

    data_embargo_notifications {
        bigint id PK
        bigint resource_id FK "unique with available_date"
        date available_date
        varchar status "24, indexed with created_at"
        timestamp claimed_at "nullable"
        timestamp sent_at "nullable"
        text last_error "nullable"
        timestamp created_at
        timestamp updated_at
    }

    resources ||--o{ data_embargo_notifications : "data embargo reminders"

    resource_listing_projections {
        bigint resource_id PK,FK
        boolean is_igsn
        boolean has_spdx_license "indexed"
        varchar workflow_status "16"
        tinyint workflow_status_rank "indexed sort"
        boolean is_dashboard_draft
        bigint resource_type_id "nullable, indexed"
        varchar resource_type_slug "nullable"
        varchar resource_type_sort "indexed sort"
        bigint community_id "nullable, indexed"
        bigint curator_user_id "nullable, indexed"
        varchar curator_name "indexed sort"
        smallint publication_year "nullable, indexed"
        smallint sort_year "indexed sort"
        varchar sort_doi "indexed sort"
        varchar main_title "1000"
        varchar main_title_sort "512, indexed prefix"
        varchar first_creator_sort "indexed sort"
        varchar created_sort "40, indexed"
        varchar updated_sort "40, indexed"
        text search_text
        text party_search_text "nullable"
        text party_name_search_text "nullable"
        boolean curation_started "default: false"
        tinyint curation_progress "unsigned, default: 0"
        tinyint curation_manual_open "unsigned, default: 8"
        boolean curation_open "default: false"
        timestamp curation_activity_at "nullable"
        timestamp curation_published_at "nullable"
        timestamp curation_waiting_since "nullable"
        boolean curation_needs_help "default: false"
        date curation_deadline "nullable"
        text curation_contact "nullable"
        timestamp created_at
        timestamp updated_at
    }
    %% resource_listing_projections curation_activity_sort: index(curation_started, workflow_status, curation_activity_at, resource_id)
    %% resource_listing_projections curation_deadline_sort: index(curation_started, curation_deadline, resource_id)
    %% resource_listing_projections curation_progress_sort: index(curation_started, curation_progress, resource_id)

    resource_party_name_terms {
        bigint id PK
        bigint resource_id FK "indexed, cascade delete"
        text term "normalized public party name"
    }

    %% Derived current contact variants from creators and contact contributors.
    resource_contact_points {
        bigint id PK
        bigint resource_id FK "indexed, cascade delete"
        varchar identity_key "64"
        char variant_key "64"
        varchar orcid "19, nullable"
        varchar display_name "1000"
        varchar email "255, nullable"
        varchar email_normalized "255, nullable"
        varchar name_sort "1000"
    }
    %% resource_contact_points contact_resource_variant_unique: unique(resource_id, variant_key)
    %% resource_contact_points contact_variant_resource_index: index(variant_key, resource_id)
    %% resource_contact_points contact_identity_variant_index: index(identity_key, variant_key)

    %% RESOURCE CURATION WORKFLOW

    resource_curation_states {
        bigint resource_id PK,FK "unsigned, CASCADE on delete"
        bigint started_by FK "unsigned, nullable, SET NULL on delete"
        varchar start_source "30"
        timestamp started_at
        int checklist_version "unsigned, default: 1"
        bigint lead_curator_id FK "unsigned, nullable, SET NULL on delete"
        varchar waiting_for "20, nullable"
        text waiting_text "nullable"
        timestamp waiting_since "nullable"
        text needs_help_text "nullable"
        date deadline "nullable"
        text deadline_reason "nullable"
        timestamp last_activity_at
        bigint revision "unsigned, default: 0"
    }

    resource_curators {
        bigint id PK "unsigned"
        bigint resource_id FK "unsigned, CASCADE on delete"
        bigint user_id FK "unsigned, CASCADE on delete"
        bigint assigned_by FK "unsigned, nullable, SET NULL on delete"
        timestamp assigned_at
    }
    %% resource_curators unique(resource_id, user_id)
    %% resource_curators index(user_id, resource_id)

    resource_checklist_items {
        bigint id PK "unsigned"
        bigint resource_id FK "unsigned, CASCADE on delete"
        varchar item_key "80"
        varchar state "20"
        text reason "nullable"
        bigint changed_by FK "unsigned, nullable, SET NULL on delete"
        varchar changed_by_name "255, nullable"
        timestamp changed_at
        bigint revision "unsigned, default: 0"
    }
    %% resource_checklist_items unique(resource_id, item_key)

    resource_curation_events {
        bigint id PK "unsigned"
        bigint resource_id FK "unsigned, CASCADE on delete"
        varchar type "60"
        bigint user_id FK "unsigned, nullable, SET NULL on delete"
        varchar actor_name "255"
        json payload
        text body "nullable"
        bigint revision "unsigned, default: 0"
        timestamp created_at
        timestamp edited_at "nullable"
        timestamp deleted_at "nullable"
    }
    %% resource_curation_events curation_event_cursor: index(resource_id, created_at, id)
    %% resource_curation_events curation_event_type: index(resource_id, type, id)

    resource_review_link_dispatches {
        bigint id PK "unsigned"
        bigint resource_id FK "unsigned, CASCADE on delete"
        char operation_id "36"
        varchar kind "20"
        bigint sent_by FK "unsigned, nullable, SET NULL on delete"
        timestamp queued_at
        int queued_recipients "unsigned"
        json queued_recipient_keys "nullable"
        int skipped_recipients "unsigned, default: 0"
    }
    %% resource_review_link_dispatches curation_dispatch_operation: unique(resource_id, operation_id)

    resource_doi_registration_evidence {
        bigint id PK "unsigned"
        bigint resource_id FK "unsigned, CASCADE on delete"
        varchar doi "255"
        varchar environment "20"
        varchar state "20"
        varchar source "30"
        timestamp confirmed_at
    }
    %% resource_doi_registration_evidence curation_registration_identity: unique(resource_id, doi, environment)

    resource_data_locations {
        bigint id PK "unsigned"
        bigint resource_id FK "unsigned, CASCADE on delete"
        varchar type "30"
        text location
        bigint created_by FK "unsigned, nullable, SET NULL on delete"
        bigint revision "unsigned, default: 0"
        timestamp created_at "nullable"
        timestamp updated_at "nullable"
    }

    resource_curation_mentions {
        bigint id PK "unsigned"
        bigint event_id FK "unsigned, CASCADE on delete"
        bigint user_id FK "unsigned, CASCADE on delete"
    }
    %% resource_curation_mentions unique(event_id, user_id)

    resource_curation_notifications {
        bigint id PK "unsigned"
        bigint event_id FK "unsigned, CASCADE on delete"
        bigint user_id FK "unsigned, CASCADE on delete"
        varchar type "30"
        timestamp queued_at "nullable"
    }
    %% resource_curation_notifications curation_notification_unique: unique(event_id, user_id, type)

    %% =========================================================================
    %% RESOURCE RELATIONSHIP TABLES
    %% =========================================================================

    titles {
        bigint id PK
        bigint resource_id FK
        bigint title_type_id FK
        varchar value "max 1000"
        varchar language "xml:lang"
        timestamp created_at
        timestamp updated_at
    }

    resource_creators {
        bigint id PK
        bigint resource_id FK
        varchar creatorable_type "Person|Institution"
        bigint creatorable_id
        int position
        boolean keep_separate_in_editor "default false"
        boolean is_contact
        varchar email
        varchar website
        varchar name_snapshot "nullable, resource-specific creator name"
        varchar given_name_snapshot "nullable, Person only"
        varchar family_name_snapshot "nullable, Person only"
        timestamp created_at
        timestamp updated_at
    }

    resource_contributors {
        bigint id PK
        bigint resource_id FK
        varchar contributorable_type "Person|Institution"
        bigint contributorable_id
        int position
        varchar email "nullable, Contact Person only"
        varchar website "nullable, Contact Person only"
        timestamp created_at
        timestamp updated_at
    }

    resource_contributor_contributor_type {
        bigint id PK
        bigint resource_contributor_id FK
        bigint contributor_type_id FK
        timestamp created_at
        timestamp updated_at
    }

    affiliations {
        bigint id PK
        varchar affiliatable_type "Creator|Contributor"
        bigint affiliatable_id
        text name
        varchar identifier "ROR URL"
        varchar identifier_scheme
        varchar scheme_uri
        timestamp created_at
        timestamp updated_at
    }

    subjects {
        bigint id PK
        bigint resource_id FK
        varchar value
        varchar language
        varchar subject_scheme "GCMD, MSL, etc."
        varchar scheme_uri
        varchar value_uri
        varchar classification_code
        text breadcrumb_path
        timestamp created_at
        timestamp updated_at
    }

    dates {
        bigint id PK
        bigint resource_id FK
        bigint date_type_id FK
        varchar date_value "max 35, ISO 8601 datetime"
        varchar start_date "max 35"
        varchar end_date "max 35"
        varchar date_information
        timestamp created_at
        timestamp updated_at
    }

    descriptions {
        bigint id PK
        bigint resource_id FK
        bigint description_type_id FK
        text value
        longtext landing_page_html
        varchar language "max 35, BCP 47 language tag"
        timestamp created_at
        timestamp updated_at
    }

    geo_locations {
        bigint id PK
        bigint resource_id FK
        varchar geo_type "10, point/box/polygon"
        text place
        varchar start_date "10, YYYY/YYYY-MM/YYYY-MM-DD, nullable"
        varchar end_date "10, YYYY/YYYY-MM/YYYY-MM-DD, nullable"
        varchar temporal_mode "8, instant/interval, nullable"
        varchar start_time "8, HH:MM[:SS], nullable"
        varchar end_time "8, HH:MM[:SS], nullable"
        varchar timezone "100, nullable"
        int position "unsigned, default 0, IDX(resource_id, position)"
        varchar location_type "100, nullable"
        text location_description
        text locality_description
        varchar country "255, nullable"
        varchar province "255, nullable"
        varchar county "255, nullable"
        varchar city "255, nullable"
        decimal point_longitude "11,8"
        decimal point_latitude "10,8"
        decimal elevation "10,2"
        varchar elevation_unit
        decimal west_bound_longitude "11,8"
        decimal east_bound_longitude "11,8"
        decimal south_bound_latitude "10,8"
        decimal north_bound_latitude "10,8"
        json polygon_points
        decimal in_polygon_point_longitude "11,8"
        decimal in_polygon_point_latitude "10,8"
        timestamp created_at
        timestamp updated_at
    }

    related_identifiers {
        bigint id PK
        bigint resource_id FK
        varchar identifier "max 2183"
        bigint identifier_type_id FK
        bigint relation_type_id FK
        varchar relation_type_information "nullable, DataCite 4.7"
        mediumtext citation_label "nullable"
        json citation_label_parts "nullable"
        varchar source "100, nullable"
        varchar resource_type_general "100, nullable"
        varchar related_metadata_scheme
        varchar scheme_uri
        varchar scheme_type
        int position
        timestamp created_at
        timestamp updated_at
    }

    related_items {
        bigint id PK
        bigint resource_id FK
        varchar related_item_type "DataCite resourceTypeGeneral (PascalCase)"
        bigint relation_type_id FK
        text relation_type_information "nullable"
        smallint publication_year "nullable"
        varchar volume "nullable"
        varchar issue "nullable"
        varchar number "nullable"
        varchar number_type "Article|Chapter|Report|Other"
        varchar first_page "nullable"
        varchar last_page "nullable"
        varchar publisher "nullable"
        varchar edition "max 255, nullable"
        varchar identifier "max 2183, nullable"
        varchar identifier_type "DOI|ISBN|URL|..."
        varchar related_metadata_scheme "nullable"
        varchar scheme_uri "nullable"
        varchar scheme_type "nullable"
        int position
        timestamp created_at
        timestamp updated_at
    }

    related_item_titles {
        bigint id PK
        bigint related_item_id FK
        varchar title
        varchar title_type "MainTitle|Subtitle|TranslatedTitle|AlternativeTitle"
        varchar language "nullable"
        int position
        timestamp created_at
        timestamp updated_at
    }

    related_item_creators {
        bigint id PK
        bigint related_item_id FK
        varchar name_type "Personal|Organizational"
        varchar name
        varchar given_name "nullable"
        varchar family_name "nullable"
        varchar name_identifier "nullable"
        varchar name_identifier_scheme "ORCID|ROR|ISNI"
        varchar scheme_uri "nullable"
        int position
        timestamp created_at
        timestamp updated_at
    }

    related_item_creator_affiliations {
        bigint id PK
        bigint related_item_creator_id FK
        varchar name
        varchar affiliation_identifier "nullable, ROR/GRID URL"
        varchar scheme "nullable"
        varchar scheme_uri "nullable"
        int position
        timestamp created_at
        timestamp updated_at
    }

    related_item_contributors {
        bigint id PK
        bigint related_item_id FK
        varchar contributor_type
        varchar name_type "Personal|Organizational"
        varchar name
        varchar given_name "nullable"
        varchar family_name "nullable"
        varchar name_identifier "nullable"
        varchar name_identifier_scheme "ORCID|ROR|ISNI"
        varchar scheme_uri "nullable"
        int position
        timestamp created_at
        timestamp updated_at
    }

    related_item_contributor_affiliations {
        bigint id PK
        bigint related_item_contributor_id FK
        varchar name
        varchar affiliation_identifier "nullable"
        varchar scheme "nullable"
        varchar scheme_uri "nullable"
        int position
        timestamp created_at
        timestamp updated_at
    }

    funding_references {
        bigint id PK
        bigint resource_id FK
        varchar funder_name
        varchar funder_identifier "ROR URL"
        bigint funder_identifier_type_id FK
        varchar scheme_uri
        varchar award_number
        varchar award_uri
        text award_title
        int position
        timestamp created_at
        timestamp updated_at
    }

    resource_rights {
        bigint id PK
        bigint resource_id FK
        bigint rights_id FK "nullable, optional catalog link"
        text rights_text "nullable, imported DataCite rights"
        varchar rights_uri "512, nullable"
        varchar rights_identifier "nullable"
        varchar rights_identifier_scheme "100, nullable"
        varchar scheme_uri "512, nullable"
        varchar language "10, nullable"
        varchar source "100, nullable"
        timestamp created_at
        timestamp updated_at
    }

    sizes {
        bigint id PK
        bigint resource_id FK
        decimal numeric_value "20,4 nullable e.g. 3"
        varchar unit "255 nullable e.g. m or DataCite free-text"
        varchar type "100 nullable e.g. Drilled Length"
        timestamp created_at
        timestamp updated_at
    }

    formats {
        bigint id PK
        bigint resource_id FK
        varchar value "MIME type"
        timestamp created_at
        timestamp updated_at
    }

    resource_assessments {
        bigint id PK
        bigint resource_id FK "UK, 1:1 with resources"
        varchar status
        decimal total_score "6,2 nullable"
        varchar assessed_identifier "nullable"
        text error_message "nullable"
        json payload "nullable"
        timestamp assessed_at "nullable"
        timestamp assessment_started_at "nullable, microsecond precision for result ordering"
        timestamp created_at
        timestamp updated_at
    }

    resource_assessment_refreshes {
        bigint resource_id PK, FK "1:1 with resources, cascade delete"
        varchar status "20, indexed"
        int generation "unsigned, default 1"
        uuid claim_token "nullable"
        bigint queue_job_id "nullable, queued database job ID"
        smallint attempts "unsigned, default 0"
        smallint service_attempts "unsigned, default 0"
        timestamp requested_at "microsecond precision for publication ordering"
        timestamp available_at "nullable, indexed"
        timestamp lease_expires_at "nullable, indexed"
        timestamp completed_at "nullable"
        text last_error "nullable"
        timestamp created_at
        timestamp updated_at
    }

    assessment_runs {
        uuid id PK
        varchar scope "20, indexed"
        varchar status "30, indexed"
        varchar active_scope UK "20, nullable"
        bigint initiated_by_user_id FK "nullable"
        bigint last_controlled_by_user_id FK "nullable"
        varchar fuji_base_url "500"
        varchar metric_version "100, nullable"
        boolean use_datacite
        boolean use_github
        boolean use_headless "default false"
        tinyint concurrency "unsigned, default 2"
        smallint requests_per_minute "unsigned, default 80"
        bigint snapshot_max_resource_id "unsigned, default 0"
        bigint preparation_cursor "unsigned, default 0"
        int total "unsigned, default 0"
        int processed "unsigned, default 0"
        int assessed "unsigned, default 0"
        int failed "unsigned, default 0"
        int skipped "unsigned, default 0"
        int pending "unsigned, default 0"
        text pause_reason "nullable"
        text last_error "nullable"
        timestamp started_at "nullable"
        timestamp prepared_at "nullable"
        timestamp paused_at "nullable"
        timestamp cancelled_at "nullable"
        timestamp completed_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    assessment_run_items {
        bigint id PK
        uuid run_id FK
        bigint resource_id FK "nullable"
        varchar identifier "255, nullable"
        varchar status "30, indexed"
        smallint attempts "unsigned, default 0"
        smallint last_http_status "unsigned, nullable"
        text error_message "nullable"
        timestamp available_at "nullable"
        timestamp processing_started_at "nullable"
        timestamp lease_expires_at "nullable, indexed"
        timestamp processed_at "nullable"
        timestamp created_at
        timestamp updated_at
    }
    %% assessment_run_items unique(run_id, resource_id)

    %% =========================================================================
    %% APPLICATION-SPECIFIC TABLES
    %% =========================================================================

    database_dump_exports {
        uuid id PK
        bigint user_id FK
        varchar target_key "50"
        varchar target_label "100"
        varchar connection_name "100"
        varchar database_name "255"
        varchar status "30, indexed"
        varchar disk "50"
        varchar path "500, nullable"
        varchar filename "nullable"
        unsigned_bigint size_bytes "nullable"
        varchar sha256 "64, nullable"
        varchar server_version "nullable"
        varchar dump_client "nullable"
        json dump_options "nullable"
        timestamp requested_at "nullable, indexed"
        timestamp started_at "nullable"
        timestamp finished_at "nullable"
        timestamp expires_at "nullable, indexed"
        text error_message "nullable"
        int download_count "default 0"
        timestamp last_downloaded_at "nullable"
        timestamp created_at
        timestamp updated_at
    }
    %% database_dump_exports indexes: index(user_id, status), index(target_key, requested_at)

    database_dump_downloads {
        bigint id PK
        uuid database_dump_export_id FK
        bigint user_id FK
        varchar ip_address "45, nullable"
        text user_agent "nullable"
        timestamp downloaded_at "default current"
        timestamp created_at
        timestamp updated_at
    }
    %% database_dump_downloads indexes: index(database_dump_export_id, downloaded_at)

    landing_page_templates {
        bigint id PK
        varchar name UK
        varchar slug UK
        boolean is_default "default false"
        varchar template_type "resource|igsn, default 'resource'"
        varchar logo_path "nullable"
        varchar logo_filename "nullable"
        json right_column_order
        json left_column_order
        json hidden_sections "nullable; hidden DOI and IGSN modules, including Usage"
        smallint creator_display_limit "default 50"
        smallint contributor_display_limit "default 50"
        smallint citation_author_display_limit "default 50"
        boolean show_missing_values "default true; N/A for missing IGSN metadata"
        bigint created_by FK "nullable"
        timestamp created_at
        timestamp updated_at
    }

    landing_page_template_date_type_exclusions {
        bigint landing_page_template_id PK, FK
        bigint date_type_id PK, FK
    }

    landing_page_template_relation_type_exclusions {
        bigint landing_page_template_id PK, FK
        bigint relation_type_id PK, FK
    }

    landing_pages {
        bigint id PK
        bigint resource_id FK "UK, 1:1 with resources; cascade delete"
        varchar doi_prefix
        varchar slug "unique with doi_prefix"
        varchar template
        bigint landing_page_template_id FK "nullable"
        varchar ftp_url
        varchar primary_download_label "255, nullable"
        bigint ftp_format_id FK "nullable"
        bigint ftp_size_id FK "nullable"
        boolean downloads_unavailable
        bigint external_domain_id FK "nullable"
        varchar external_path "2048, nullable"
        boolean is_published
        boolean manual_review "default false"
        boolean manual_draft "default false"
        varchar preview_token UK
        timestamp published_at
        boolean is_tombstone "default false, indexed"
        varchar tombstone_reason "40, nullable"
        text tombstone_statement "nullable"
        timestamp tombstoned_at "nullable"
        bigint tombstoned_by_user_id FK "nullable, null on user deletion"
        int tombstone_revision "unsigned, default 0"
        int view_count
        timestamp last_viewed_at
        timestamp created_at
        timestamp updated_at
    }

    resource_tombstone_transitions {
        bigint id PK
        bigint resource_id FK "cascade delete"
        bigint user_id FK "nullable, null on user deletion"
        json activity_actor "nullable, initiator identity snapshot"
        int revision "unsigned"
        varchar action "30"
        varchar reason "40, nullable"
        text statement "nullable"
        json snapshot "nullable"
        varchar doi
        boolean test_mode
        varchar previous_state "20, nullable"
        text previous_url "nullable"
        varchar target_state "20"
        text target_url
        varchar status "20, default pending"
        smallint attempts "unsigned, default 0"
        timestamp available_at "nullable"
        timestamp completed_at "nullable"
        text last_error "nullable"
        timestamp created_at
        timestamp updated_at
    }
    %% resource_tombstone_transitions unique(resource_id, revision), index(status, available_at)

    landing_page_files {
        bigint id PK
        bigint landing_page_id FK
        varchar url "2048"
        varchar label "255, nullable"
        bigint format_id FK "nullable"
        bigint size_id FK "nullable"
        smallint position "default 0"
        timestamp created_at
        timestamp updated_at
    }

    landing_page_links {
        bigint id PK
        bigint landing_page_id FK
        varchar url "2048"
        varchar label "255"
        bigint format_id FK "nullable"
        bigint size_id FK "nullable"
        smallint position "default 0, UK(landing_page_id, position)"
        timestamp created_at
        timestamp updated_at
    }

    %% COUNTER usage, collected only after explicit activation.
    usage_list_versions {
        bigint id PK
        char checksum UK "64"
        json rules
        json sources
        timestamp created_at
    }

    usage_tracking_state {
        tinyint id PK "singleton, id 1"
        timestamp started_at "microseconds, nullable; permanent activation boundary"
        boolean paused "default false"
        timestamp paused_at "microseconds, nullable"
        bigint list_version_id FK "nullable; active classification version"
        bigint metrics_revision "unsigned, default 0"
        timestamp last_aggregated_at "nullable"
        date data_through "nullable"
    }

    usage_aggregation_days {
        date day PK
        timestamp finalized_at "nullable"
        boolean incomplete "default false"
    }

    usage_events {
        bigint id PK
        bigint landing_page_id FK "cascade delete"
        varchar event_type "16; investigation or request"
        varchar access_method "8; Regular or Machine"
        char session_hash "64; pseudonymous hourly session"
        char target_hash "64"
        date day "indexed"
        bigint occurred_at_ms "unsigned"
        bigint list_version_id FK
    }
    %% usage_events index(day, landing_page_id, access_method)

    usage_search_events {
        bigint id PK
        varchar portal_scope "8; doi or igsn"
        text normalized_term
        char term_hash "64"
        varchar access_method "8; Regular or Machine"
        char session_hash "64; pseudonymous hourly session"
        date day "indexed"
        bigint occurred_at_ms "unsigned"
        bigint list_version_id FK
    }

    usage_daily_metrics {
        bigint id PK
        bigint landing_page_id FK "cascade delete"
        date day "indexed"
        varchar access_method "8; Regular or Machine"
        bigint total_investigations "unsigned"
        bigint unique_investigations "unsigned"
        bigint total_requests "unsigned, nullable for IGSNs"
        bigint unique_requests "unsigned, nullable for IGSNs"
    }
    %% usage_daily_metrics unique(landing_page_id, day, access_method)

    usage_monthly_metrics {
        bigint id PK
        bigint landing_page_id FK "cascade delete"
        date month "first day of UTC month, indexed"
        varchar access_method "8; Regular or Machine"
        bigint total_investigations "unsigned"
        bigint unique_investigations "unsigned"
        bigint total_requests "unsigned, nullable for IGSNs"
        bigint unique_requests "unsigned, nullable for IGSNs"
    }
    %% usage_monthly_metrics unique(landing_page_id, month, access_method)

    usage_search_daily_metrics {
        bigint id PK
        date day "indexed"
        varchar portal_scope "8; doi or igsn"
        text normalized_term
        char term_hash "64"
        varchar access_method "8; Regular or Machine"
        bigint search_count "unsigned"
    }
    %% usage_search_daily_metrics unique(day, portal_scope, term_hash, access_method)
    %% Periods, hashes, and search scopes have no FK constraints.
    %% List versions are retained; deleting a landing page cascades only its events and resource metrics.

    %% landing_page_daily_statistics and portal_search_daily_statistics freeze at COUNTER activation.
    landing_page_daily_statistics {
        bigint id PK
        bigint landing_page_id FK
        date statistic_date "UK with landing_page_id"
        int page_view_count "default 0"
        int file_download_click_count "default 0"
        timestamp created_at
        timestamp updated_at
    }

    portal_search_daily_statistics {
        bigint id PK
        date statistic_date "UK with normalized_term"
        varchar normalized_term "255"
        int search_count "default 0"
        timestamp created_at
        timestamp updated_at
    }

    public_traffic_hourly_statistics {
        bigint id PK
        timestamp bucket_started_at UK
        int landing_page_unique_visitor_count "default 0"
        int portal_unique_visitor_count "default 0"
        int combined_unique_visitor_count "default 0"
        tinyint observed_minute_count "default 0"
        timestamp last_observed_minute_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    %% Homepage news: dates are stored in UTC and edited in Europe/Berlin.
    news {
        bigint_unsigned id PK "auto-increment"
        varchar title "255, required"
        longtext body_markdown "required, Markdown"
        varchar kind "20, regular or temporary"
        datetime starts_at "nullable, UTC"
        datetime ends_at "nullable, UTC, exclusive end"
        boolean is_scheduled "required, default false"
        datetime archived_at "nullable, UTC"
        bigint_unsigned created_by_user_id FK "nullable, ON DELETE SET NULL"
        bigint_unsigned updated_by_user_id FK "nullable, ON DELETE SET NULL"
        int revision "required, positive, default 1"
        datetime created_at "nullable, UTC"
        datetime updated_at "nullable, UTC"
    }
    %% CHECK news_publication_shape and news_schedule_lookup are detailed below.

    homepage_news_state {
        int id PK "CHECK id = 1, no auto-increment"
        bigint_unsigned active_news_id FK "required, ON DELETE RESTRICT"
        int revision "required, positive, default 1"
        datetime created_at "nullable, UTC"
        datetime updated_at "nullable, UTC"
    }
    %% CHECK homepage_news_singleton: id = 1 AND revision > 0.

    settings {
        bigint id PK
        varchar key UK
        text value
    }

    contact_messages {
        bigint id PK
        bigint resource_id FK
        bigint resource_creator_id FK
        bigint resource_contributor_id FK
        varchar repository_contact_type "16, nullable"
        boolean send_to_all
        varchar sender_name
        varchar sender_email
        text message
        boolean copy_to_sender
        varchar ip_address
        int recipient_count
        int delivered_recipient_count
        timestamp queued_at
        timestamp sent_at
        timestamp failed_at
        text failure_reason
        timestamp created_at
        timestamp updated_at
    }

    thesaurus_settings {
        bigint id PK
        varchar type UK
        varchar display_name
        boolean is_active
        boolean is_elmo_active
        boolean is_elmo_msl_active "default true"
        varchar version "nullable"
        timestamp created_at
        timestamp updated_at
    }

    right_resource_type_exclusions {
        bigint id PK
        bigint right_id FK
        bigint resource_type_id FK
        varchar editor "16, default: ernie, UK(right_id, resource_type_id, editor)"
        timestamp created_at
        timestamp updated_at
    }
    %% unique_editor_exclusion: UNIQUE(right_id, resource_type_id, editor)

    landing_page_domains {
        bigint id PK
        varchar domain UK "max 768"
        timestamp created_at
        timestamp updated_at
    }

    alternate_identifiers {
        bigint id PK
        bigint resource_id FK
        varchar value
        varchar type
        int position "unsigned, default 0"
        timestamp created_at
        timestamp updated_at
    }

    %% =========================================================================
    %% PID SETTINGS & INSTRUMENTS (PID4INST)
    %% =========================================================================

    pid_settings {
        bigint id PK
        varchar type UK
        varchar display_name
        boolean is_active
        boolean is_elmo_active
        boolean is_elmo_msl_active "default true"
        timestamp created_at
        timestamp updated_at
    }

    resource_instruments {
        bigint id PK
        bigint resource_id FK
        varchar instrument_pid "max 512"
        varchar instrument_pid_type "max 50, default Handle"
        varchar instrument_name "max 1024"
        int position "unsigned, default 0"
        timestamp created_at
        timestamp updated_at
    }

    %% =========================================================================
    %% SYSTEM MONITORING TABLES
    %% =========================================================================

    system_metric_samples {
        bigint id PK
        timestamp recorded_at UK
        decimal cpu_usage_percent "5,2 nullable"
        decimal memory_usage_percent "5,2"
        bigint memory_used_bytes "unsigned"
        bigint memory_total_bytes "unsigned"
        bigint cpu_total_ticks "unsigned"
        bigint cpu_idle_ticks "unsigned"
    }

    background_job_records {
        bigint id PK
        varchar kind "queue, run, aggregate or task"
        varchar type "job type key"
        varchar name "job class or label"
        uuid job_uuid UK "nullable; single queue job"
        varchar group_type "nullable; unique with group_id"
        varchar group_id "nullable; run ID or hour"
        varchar connection_name "nullable"
        varchar queue "nullable"
        bigint queue_job_id "nullable"
        varchar status
        smallint attempts "default 0"
        smallint max_tries "nullable"
        bigint processed "nullable"
        bigint total "nullable"
        bigint failed_items "nullable"
        varchar progress_message "nullable"
        json context "nullable"
        varchar error_class "nullable"
        varchar error_message "max 1000, nullable"
        bigint initiated_by_user_id FK "nullable"
        bigint controlled_by_user_id FK "nullable"
        timestamp queued_at "nullable"
        timestamp started_at "nullable"
        timestamp finished_at "nullable"
        timestamp last_seen_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    %% =========================================================================
    %% COMMUNITY TABLES
    %% =========================================================================

    communities {
        bigint id PK
        varchar name UK
        bigint landing_page_template_id FK "nullable"
        bigint igsn_landing_page_template_id FK "nullable"
        timestamp created_at
        timestamp updated_at
    }

    community_name_aliases {
        bigint id PK
        bigint community_id FK
        varchar name
        varchar name_key UK
    }
    %% =========================================================================
    %% LARAVEL FRAMEWORK TABLES
    %% =========================================================================

    cache {
        varchar key PK
        mediumtext value
        int expiration
    }

    cache_locks {
        varchar key PK
        varchar owner
        int expiration
    }

    jobs {
        bigint id PK
        varchar queue
        longtext payload
        tinyint attempts
        int reserved_at
        int available_at
        int created_at
    }

    job_batches {
        varchar id PK
        varchar name
        int total_jobs
        int pending_jobs
        int failed_jobs
        longtext failed_job_ids
        mediumtext options
        int cancelled_at
        int created_at
        int finished_at
    }

    failed_jobs {
        bigint id PK
        varchar uuid UK
        text connection
        text queue
        longtext payload
        longtext exception
        timestamp failed_at
    }

    %% =========================================================================
    %% IGSN TABLES (Physical Sample Management)
    %% =========================================================================

    igsn_csv_imports {
        uuid id PK
        bigint user_id FK "unsigned, CASCADE on delete"
        uuid request_id "nullable, UK(user_id, request_id)"
        char sha256 "64"
        varchar filename "255"
        varchar status "12"
        int_unsigned sequence "default 0"
        int_unsigned next_offset "nullable"
        int_unsigned next_row "default 2"
        int_unsigned total "nullable"
        int_unsigned created "default 0"
        int_unsigned failed "default 0"
        json error "nullable"
        timestamp created_at "nullable"
        timestamp updated_at "nullable"
        json wfo_release_snapshot "nullable"
        int_unsigned last_written_row "default 0"
        smallint_unsigned datacite_mapping_version "nullable, legacy mapping when NULL"
    }

    igsn_metadata {
        bigint id PK
        bigint resource_id FK "1:1 unique"
        bigint parent_resource_id FK "hierarchy"
        varchar sample_type
        varchar material
        boolean is_private
        decimal depth_min "10,2"
        decimal depth_max "10,2"
        varchar depth_scale
        text sample_purpose
        varchar collection_method
        text collection_method_description
        varchar collection_date_precision
        varchar cruise_field_program
        varchar platform_type
        varchar platform_name
        varchar platform_description
        varchar current_archive
        varchar current_archive_contact
        varchar original_archive
        varchar original_archive_contact
        varchar sample_access
        varchar operator
        varchar coordinate_system
        varchar user_code "255"
        json description_json
        json collector "nullable"
        json datacite_csv_metadata "nullable, DataCite subjects from CSV"
        varchar sample_image_source_url "2048"
        varchar sample_image_external_url "2048"
        varchar sample_image_storage_path "2048"
        varchar sample_image_mime_type "100"
        bigint sample_image_size "unsigned"
        varchar upload_status
        timestamp simulated_registered_at "nullable"
        text upload_error_message
        varchar csv_filename
        int csv_row_number
        timestamp created_at
        timestamp updated_at
    }

    igsn_hierarchy_references {
        bigint source_resource_id PK "unsigned"
        varchar kind PK "16"
        varchar target_key PK "255"
    }
    %% igsn_hierarchy_references igsn_hierarchy_target_idx: index(kind, target_key, source_resource_id)

    igsn_listing_hierarchy {
        bigint resource_id PK "unsigned"
        varchar identifier_key "255, nullable, indexed"
        varchar declared_parent_key "255, nullable, indexed"
        bigint declared_parent_id "unsigned, nullable, indexed"
        bigint candidate_parent_id "unsigned, nullable, before cycle handling"
        bigint parent_id "unsigned, nullable, displayed parent"
        boolean has_parent_declaration "default false"
        boolean parent_unavailable "default false"
        boolean indexed "default false"
        boolean dirty "default true"
        uuid family_generation "nullable, cache version for family roots"
    }
    %% igsn_listing_hierarchy igsn_hierarchy_children_idx: index(parent_id, indexed, resource_id)
    %% igsn_listing_hierarchy igsn_hierarchy_dirty_idx: index(dirty, resource_id)

    igsn_operators {
        bigint id PK
        bigint resource_id FK
        text value
        char normalized_value_hash "64"
        int position "unsigned"
        timestamp created_at
        timestamp updated_at
    }

    igsn_methods {
        bigint id PK
        bigint resource_id FK
        varchar scheme "nullable"
        text value
        char normalized_value_hash "64"
        int position "unsigned"
        timestamp created_at
        timestamp updated_at
    }

    igsn_measurements {
        bigint id PK
        bigint resource_id FK
        varchar type "32"
        varchar start_value "nullable"
        varchar end_value "nullable"
        varchar unit "nullable"
        varchar end_unit "nullable"
        char normalized_value_hash "64"
        int position "unsigned"
        timestamp created_at
        timestamp updated_at
    }

    igsn_metadata_values {
        bigint id PK
        bigint resource_id FK
        varchar type "64"
        text value
        char normalized_value_hash "64"
        int position "unsigned"
        timestamp created_at
        timestamp updated_at
    }

    igsn_classifications {
        bigint id PK
        bigint resource_id FK
        varchar value
        varchar classification_type "20, nullable, indexed"
        smallint position
        timestamp created_at
        timestamp updated_at
    }

    igsn_geological_ages {
        bigint id PK
        bigint resource_id FK
        varchar value
        smallint position
        timestamp created_at
        timestamp updated_at
    }

    igsn_geological_units {
        bigint id PK
        bigint resource_id FK
        varchar value
        smallint position
        timestamp created_at
        timestamp updated_at
    }

    %% =========================================================================
    %% ASSISTANCE TABLES (Relation Discovery)
    %% =========================================================================

    suggested_relations {
        bigint id PK
        bigint resource_id FK
        varchar identifier "2183"
        char identifier_hash "64, generated SHA2, MySQL/MariaDB only"
        bigint identifier_type_id FK
        bigint relation_type_id FK
        varchar source
        varchar source_title "nullable"
        varchar source_type "nullable"
        varchar source_publisher "nullable"
        varchar source_publication_date "nullable"
        timestamp discovered_at
        timestamp created_at
        timestamp updated_at
    }

    dismissed_relations {
        bigint id PK
        bigint resource_id FK
        varchar identifier "2183"
        char identifier_hash "64, generated SHA2, MySQL/MariaDB only"
        bigint relation_type_id FK
        bigint dismissed_by FK "nullable"
        varchar reason "nullable"
        timestamp created_at
        timestamp updated_at
    }

    suggested_orcids {
        bigint id PK
        bigint resource_id FK
        bigint person_id FK
        varchar suggested_orcid "19"
        decimal similarity_score "5,4"
        varchar candidate_first_name "nullable"
        varchar candidate_last_name "nullable"
        json candidate_affiliations "nullable"
        varchar source_context
        timestamp discovered_at
        timestamp created_at
        timestamp updated_at
    }

    dismissed_orcids {
        bigint id PK
        bigint person_id FK
        varchar orcid "19"
        bigint dismissed_by FK
        varchar reason "nullable"
        timestamp created_at
        timestamp updated_at
    }

    suggested_rors {
        bigint id PK
        bigint resource_id FK
        varchar entity_type
        bigint entity_id
        varchar entity_name
        varchar suggested_ror_id
        varchar suggested_name
        decimal similarity_score "5,4"
        json ror_aliases
        varchar existing_identifier "nullable"
        varchar existing_identifier_type "nullable"
        timestamp discovered_at
        timestamp created_at
        timestamp updated_at
    }

    dismissed_rors {
        bigint id PK
        varchar entity_type
        bigint entity_id
        varchar ror_id
        bigint dismissed_by FK "nullable"
        varchar reason "nullable"
        timestamp created_at
        timestamp updated_at
    }

    resource_doi_publications {
        bigint id PK
        uuid uuid UK
        bigint resource_id FK "cascade delete"
        bigint_unsigned active_resource_id UK "nullable, active publication marker; no FK"
        varchar operation "32, default doi_publication"
        bigint user_id FK "nullable, null on user deletion"
        boolean test_mode
        varchar endpoint "255"
        varchar repository "255"
        varchar prefix "64"
        varchar doi "255, nullable"
        text target_url
        varchar metadata_hash "64"
        json payload
        varchar previous_state "32, nullable"
        varchar status "40, default prepared"
        int_unsigned attempts "default 0"
        text last_error "nullable"
        varchar last_error_code "80, nullable"
        timestamp completed_at "nullable"
        timestamp created_at "nullable"
        timestamp updated_at "nullable"
    }
    %% resource_doi_publications index(resource_id, test_mode, status)
    %% active_resource_id permits at most one active publication per resource across environments; terminal publications use NULL.

    datacite_url_update_runs {
        uuid id PK
        varchar scope "20, indexed"
        varchar status "30, indexed"
        varchar active_marker UK "20, nullable"
        bigint initiated_by_user_id FK "nullable"
        bigint last_controlled_by_user_id FK "nullable"
        json activity_actor "nullable, initiator identity snapshot"
        boolean test_mode
        varchar datacite_endpoint "500"
        varchar target_base_url "500"
        varchar datacite_context_fingerprint "64, nullable"
        int_unsigned total
        int_unsigned processed
        int_unsigned updated
        int_unsigned already_current
        int_unsigned skipped
        int_unsigned failed
        text pause_reason "nullable"
        text last_error "nullable"
        timestamp started_at "nullable"
        timestamp paused_at "nullable"
        timestamp cancelled_at "nullable"
        timestamp completed_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    datacite_url_update_items {
        bigint id PK
        uuid run_id FK
        bigint resource_id FK "nullable"
        varchar identifier "255"
        varchar status "50, indexed"
        varchar before_url "2048, nullable"
        varchar target_url "2048"
        varchar datacite_state "30, nullable"
        smallint_unsigned preflight_attempts
        smallint_unsigned update_attempts
        smallint_unsigned last_http_status "nullable"
        text error_message "nullable"
        timestamp processed_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    igsn_landing_page_setup_runs {
        uuid id PK
        bigint_unsigned user_id FK "nullable, set null on user deletion"
        boolean publish
        bigint_unsigned landing_page_template_id "nullable, explicit template ID snapshot"
        timestamp created_at "nullable"
        timestamp updated_at "nullable"
    }
    %% igsn_lp_setup_user_created: index(user_id, created_at)

    igsn_landing_page_setup_items {
        bigint_unsigned id PK
        uuid run_id FK "cascade on run deletion"
        bigint_unsigned resource_id "resource ID snapshot, unique per run"
        varchar identifier "255, selected IGSN"
        varchar status "10"
        varchar error "255, nullable"
    }
    %% igsn_lp_setup_resource: unique(run_id, resource_id)
    %% igsn_lp_setup_progress: index(run_id, status, id)

    igsn_registration_runs {
        uuid id PK
        bigint initiated_by_user_id FK "nullable"
        bigint last_controlled_by_user_id FK "nullable"
        json activity_actor "nullable, initiator identity snapshot"
        varchar status "30, indexed"
        boolean test_mode
        boolean is_simulation "default false"
        varchar datacite_endpoint "500"
        varchar datacite_context_fingerprint "64, nullable"
        int_unsigned total
        int_unsigned processed
        int_unsigned registered
        int_unsigned updated
        int_unsigned failed
        int_unsigned cancelled
        text pause_reason "nullable"
        text last_error "nullable"
        timestamp started_at "nullable"
        timestamp paused_at "nullable"
        timestamp cancelled_at "nullable"
        timestamp completed_at "nullable"
        timestamp preview_confirmed_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    igsn_registration_items {
        bigint id PK
        uuid run_id FK
        bigint resource_id FK "nullable"
        varchar identifier "255"
        varchar status "30, indexed"
        varchar operation "20, nullable"
        varchar approval_fingerprint "64, nullable"
        json preview_payload "nullable"
        timestamp preview_confirmed_at "nullable"
        smallint_unsigned attempts
        smallint_unsigned last_http_status "nullable"
        text error_message "nullable"
        timestamp processed_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    %% =========================================================================
    %% OAI-PMH TABLES (Harvesting Protocol)
    %% =========================================================================

    oai_pmh_deleted_records {
        bigint id PK
        varchar oai_identifier UK
        varchar doi
        timestamp datestamp
        json sets "nullable"
        timestamp created_at
        timestamp updated_at
    }

    oai_pmh_format_records {
        bigint id PK
        varchar metadata_prefix "32 chars; composite unique with oai_identifier"
        varchar oai_identifier "700 chars; composite unique with metadata_prefix"
        varchar doi "600 chars"
        bigint_unsigned resource_id "nullable; indexed; deliberately no FK"
        varchar status "8 chars; active or deleted"
        timestamp first_available_at
        timestamp datestamp "indexed"
        json sets "last eligible OAI set memberships"
        varchar resource_type "nullable; last eligible resource type"
        boolean is_igsn "default false"
        int_unsigned export_revision
        char fingerprint "64 chars; nullable"
    }
    %% Unique oai_format_identity_unique (metadata_prefix, oai_identifier).
    %% Index oai_format_harvest_index (metadata_prefix, status, datestamp).
    %% No created_at/updated_at columns. Format history survives Resource deletion.

    oai_pmh_harvests {
        bigint id PK
        bigint_unsigned item_count
        timestamp expires_at "indexed"
        timestamp created_at
        timestamp updated_at
    }

    oai_pmh_harvest_items {
        bigint harvest_id PK, FK "cascade on delete"
        bigint_unsigned position PK "zero-based ordered position"
        varchar kind "resource, deleted, or format"
        bigint_unsigned identity_id "no FK; retained after resource deletion"
    }
    %% oai_pmh_harvest_items composite primary key (harvest_id, position) supports indexed page ranges.

    oai_pmh_resumption_tokens {
        bigint id PK
        varchar token UK "64 chars"
        varchar verb
        varchar metadata_prefix "nullable"
        varchar set_spec "nullable"
        datetime from_date "nullable, UTC"
        datetime until_date "nullable, UTC"
        bigint_unsigned cursor
        bigint_unsigned complete_list_size
        bigint harvest_id FK "nullable; cascade on delete"
        int_unsigned harvest_position "nullable; next snapshot position"
        timestamp expires_at
        timestamp created_at
        timestamp updated_at
    }

    assistant_suggestions {
        bigint id PK
        varchar assistant_id
        bigint resource_id FK
        varchar target_type
        bigint_unsigned target_id
        varchar suggested_value
        varchar suggested_label
        char suggested_value_hash "generated"
        decimal similarity_score "nullable"
        json metadata "nullable"
        timestamp discovered_at
        timestamp created_at
        timestamp updated_at
    }

    assistant_dismissed {
        bigint id PK
        varchar assistant_id
        varchar target_type
        bigint_unsigned target_id
        varchar dismissed_value
        char dismissed_value_hash "generated"
        bigint dismissed_by FK "nullable"
        varchar reason "nullable"
        timestamp created_at
        timestamp updated_at
    }

    relation_type_correction_reviews {
        bigint id PK
        bigint resource_id FK "nullable, ON DELETE SET NULL"
        bigint related_identifier_id FK "nullable, ON DELETE SET NULL"
        bigint actor_id FK "nullable, ON DELETE SET NULL"
        bigint_unsigned suggestion_id UK "snapshot ID, no FK"
        varchar decision "16"
        varchar reason "255, nullable"
        char context_fingerprint "64"
        char review_fingerprint "64"
        json snapshot
        timestamp reviewed_at
    }

    %% =========================================================================
    %% RELATIONSHIPS
    %% =========================================================================

    %% Homepage news relationships
    news }o--o| users : "created_by_user_id; ON DELETE SET NULL"
    news }o--o| users : "updated_by_user_id; ON DELETE SET NULL"
    news ||--o| homepage_news_state : "active_news_id; ON DELETE RESTRICT"

    %% Assistant module relationships
    resources ||--o{ assistant_suggestions : "has"
    users ||--o{ assistant_dismissed : "dismissed by"
    resources |o--o{ relation_type_correction_reviews : "reviewed resource"
    related_identifiers |o--o{ relation_type_correction_reviews : "reviewed identifier"
    users |o--o{ relation_type_correction_reviews : "reviewed by"

    %% Content metadata import evidence relationships
    users |o--o{ content_metadata_import_rows : "upload evidence; cascade on user deletion"

    %% Guided tour relationships
    users ||--o{ guided_tours : "creates"
    users ||--o{ user_guided_tour_assignments : "owns"
    users ||--o{ user_guided_tour_assignments : "assigned by"
    guided_tours ||--o{ user_guided_tour_assignments : "has"

    %% Database dump relationships
    users ||--o{ database_dump_exports : "requests"
    users ||--o{ database_dump_downloads : "downloads"
    users |o--o{ background_job_records : "initiates"
    users |o--o{ background_job_records : "last controls"
    database_dump_exports ||--o{ database_dump_downloads : "has"

    %% Explicit DOI publication relationships
    resources ||--o{ resource_doi_publications : "publication attempts; cascade delete"
    users |o--o{ resource_doi_publications : "approves; null on user deletion"

    %% DataCite landing-page URL migration relationships
    users |o--o{ datacite_url_update_runs : "initiates"
    users |o--o{ datacite_url_update_runs : "last controls"
    datacite_url_update_runs ||--o{ datacite_url_update_items : "contains"
    resources |o--o{ datacite_url_update_items : "migration candidate"

    %% IGSN landing page setup relationships
    users |o--o{ igsn_landing_page_setup_runs : "initiates"
    igsn_landing_page_setup_runs ||--o{ igsn_landing_page_setup_items : "contains"

    %% IGSN registration relationships
    users |o--o{ igsn_registration_runs : "initiates"
    users |o--o{ igsn_registration_runs : "last controls"
    igsn_registration_runs ||--o{ igsn_registration_items : "contains"
    resources |o--o{ igsn_registration_items : "registration target"

    %% FAIR assessment run relationships
    users |o--o{ assessment_runs : "initiates"
    users |o--o{ assessment_runs : "last controls"
    assessment_runs ||--o{ assessment_run_items : "contains"
    resources |o--o{ assessment_run_items : "assessment target"

    %% Resource curation relationships
    resources ||--o| resource_curation_states : "resource_id"
    users |o--o{ resource_curation_states : "started_by"
    users |o--o{ resource_curation_states : "lead_curator_id"
    resources ||--o{ resource_curators : "resource_id"
    users ||--o{ resource_curators : "user_id"
    users |o--o{ resource_curators : "assigned_by"
    resources ||--o{ resource_checklist_items : "resource_id"
    users |o--o{ resource_checklist_items : "changed_by"
    resources ||--o{ resource_curation_events : "resource_id"
    users |o--o{ resource_curation_events : "user_id"
    resources ||--o{ resource_review_link_dispatches : "resource_id"
    users |o--o{ resource_review_link_dispatches : "sent_by"
    resources ||--o{ resource_doi_registration_evidence : "resource_id"
    resources ||--o{ resource_data_locations : "resource_id"
    users |o--o{ resource_data_locations : "created_by"
    resource_curation_events ||--o{ resource_curation_mentions : "event_id"
    users ||--o{ resource_curation_mentions : "user_id"
    resource_curation_events ||--o{ resource_curation_notifications : "event_id"
    users ||--o{ resource_curation_notifications : "user_id"

    %% Resource core relationships
    resources ||--o| resource_datacite_sources : "retains DataCite source"
    resources ||--o| resource_listing_projections : "has listing projection"
    resources ||--o{ resource_party_name_terms : "has searchable party names"
    resources ||--o{ resource_contact_points : "has contact variants"
    resources ||--o{ titles : "has"
    resources ||--o{ resource_creators : "has"
    resources ||--o{ resource_contributors : "has"
    resources ||--o{ subjects : "has"
    resources ||--o{ dates : "has"
    resources ||--o{ descriptions : "has"
    resources ||--o{ geo_locations : "has"
    resources ||--o{ related_identifiers : "has"
    resources ||--o{ related_items : "has citations"
    resources ||--o{ funding_references : "has"
    resources ||--o{ resource_rights : "has"
    resources ||--o{ sizes : "has"
    resources ||--o{ formats : "has"
    resources ||--o| resource_assessments : "has latest assessment"
    resources ||--o| resource_assessment_refreshes : "has publication refresh"
    resources ||--o| landing_pages : "has"
    resources ||--o{ resource_tombstone_transitions : "records tombstone lifecycle"
    users |o--o{ resource_tombstone_transitions : "performs lifecycle change"
    users |o--o{ landing_pages : "activates tombstone"
    resources ||--o{ alternate_identifiers : "has"

    %% Lookup table relationships
    resources }o--o| resource_types : "type"
    resources }o--o| publishers : "published by"
    resources }o--o| languages : "language"
    resources }o--o| users : "created by"
    resources }o--o| users : "updated by"

    titles }o--|| title_types : "type"
    dates }o--|| date_types : "type"
    descriptions }o--|| description_types : "type"
    resource_contributors ||--o{ resource_contributor_contributor_type : "has roles"
    resource_contributor_contributor_type }o--|| contributor_types : "type"
    related_identifiers }o--|| identifier_types : "identifier type"
    related_identifiers }o--|| relation_types : "relation type"
    related_items }o--|| relation_types : "relation type"
    related_items ||--o{ related_item_titles : "has"
    related_items ||--o{ related_item_creators : "has"
    related_items ||--o{ related_item_contributors : "has"
    related_item_creators ||--o{ related_item_creator_affiliations : "has"
    related_item_contributors ||--o{ related_item_contributor_affiliations : "has"
    identifier_type_patterns }o--|| identifier_types : "patterns for"
    funding_references }o--o| funder_identifier_types : "identifier type"

    %% Rights statements with optional catalog links
    resource_rights }o--o| rights : "optional catalog license"

    %% Polymorphic creator/contributor relationships
    resource_creators }o--o| persons : "creator (Person)"
    resource_creators }o--o| institutions : "creator (Institution)"
    resource_contributors }o--o| persons : "contributor (Person)"
    resource_contributors }o--o| institutions : "contributor (Institution)"

    %% Affiliations (polymorphic to creators/contributors)
    affiliations }o--o| resource_creators : "affiliated with"
    affiliations }o--o| resource_contributors : "affiliated with"

    %% Contact messages
    contact_messages }o--|| resources : "for resource"
    contact_messages }o--o| resource_creators : "to creator"
    contact_messages }o--o| resource_contributors : "to contributor"

    %% License exclusions
    right_resource_type_exclusions }o--|| rights : "excludes"
    right_resource_type_exclusions }o--|| resource_types : "from type"

    %% User self-reference
    users }o--o| users : "deactivated by"

    %% Sessions (no FK constraint, just indexed)
    %% sessions.user_id references users.id but is not enforced at DB level

    %% PID4INST instrument relationships
    resources ||--o{ resource_instruments : "has"

    %% Community relationships
    resources }o--o| communities : "assigned to"
    communities ||--o{ community_name_aliases : "has names"
    communities }o--o| landing_page_templates : "inherits resource template"
    communities }o--o| landing_page_templates : "inherits IGSN template"

    %% Landing page relationships
    landing_pages }o--o| landing_page_domains : "external domain"
    landing_pages }o--o| formats : "FTP format"
    landing_pages }o--o| sizes : "FTP size"
    landing_pages ||--o{ landing_page_files : "has files"
    landing_pages ||--o{ landing_page_links : "has links"
    landing_page_files }o--o| formats : "content format"
    landing_page_files }o--o| sizes : "content size"
    landing_page_links }o--o| formats : "content format"
    landing_page_links }o--o| sizes : "content size"
    landing_pages ||--o{ landing_page_daily_statistics : "tracks daily analytics"
    landing_pages ||--o{ usage_events : "records usage; cascade delete"
    landing_pages ||--o{ usage_daily_metrics : "daily usage; cascade delete"
    landing_pages ||--o{ usage_monthly_metrics : "monthly usage; cascade delete"
    usage_tracking_state }o--o| usage_list_versions : "active classification"
    usage_events }o--|| usage_list_versions : "classified with"
    usage_search_events }o--|| usage_list_versions : "classified with"
    landing_pages }o--o| landing_page_templates : "uses template"
    landing_page_templates }o--o| users : "created by"
    landing_page_template_date_type_exclusions }o--|| landing_page_templates : "configures template"
    landing_page_template_date_type_exclusions }o--|| date_types : "excludes date type"
    landing_page_template_relation_type_exclusions }o--|| landing_page_templates : "configures template"
    landing_page_template_relation_type_exclusions }o--|| relation_types : "excludes relation type"

    %% IGSN relationships
    users ||--o{ igsn_csv_imports : "uploads"
    igsn_metadata ||--|| resources : "extends"
    igsn_metadata }o--o| resources : "parent (hierarchy)"
    %% The dotted index links are logical. Pending rows can outlive deleted resources until reconciliation.
    resources |o..o{ igsn_hierarchy_references : "sample declaring a reference (source_resource_id)"
    resources |o..o| igsn_listing_hierarchy : "indexed sample (resource_id)"
    resources |o..o{ igsn_listing_hierarchy : "explicit parent (declared_parent_id)"
    resources |o..o{ igsn_listing_hierarchy : "candidate parent (candidate_parent_id)"
    resources |o..o{ igsn_listing_hierarchy : "displayed parent (parent_id)"
    igsn_classifications }o--|| resources : "for sample"
    igsn_geological_ages }o--|| resources : "for sample"
    igsn_geological_units }o--|| resources : "for sample"
    igsn_operators }o--|| resources : "for sample"
    igsn_methods }o--|| resources : "for sample"
    igsn_measurements }o--|| resources : "for sample"
    igsn_metadata_values }o--|| resources : "for sample"

    %% OAI-PMH snapshot relationships
    resources |o..o{ oai_pmh_format_records : "logical resource_id link; no FK; history survives deletion"
    %% For kind=format, harvest_items.identity_id refers to format_records.id without an FK.
    oai_pmh_harvests ||--o{ oai_pmh_harvest_items : "ordered identities; cascade on delete"
    oai_pmh_harvests |o--o{ oai_pmh_resumption_tokens : "shared snapshot; cascade on delete"

    %% Suggested/Dismissed relations (Assistance feature)
    suggested_relations }o--|| resources : "for resource"
    suggested_relations }o--|| identifier_types : "identifier type"
    suggested_relations }o--|| relation_types : "relation type"
    dismissed_relations }o--|| resources : "for resource"
    dismissed_relations }o--|| relation_types : "relation type"
    dismissed_relations }o--o| users : "dismissed by"

    %% Suggested/Dismissed ORCIDs (Assistance feature)
    suggested_orcids }o--|| resources : "for resource"
    suggested_orcids }o--|| persons : "for person"
    dismissed_orcids }o--|| persons : "for person"
    dismissed_orcids }o--o| users : "dismissed by"

    %% Suggested/Dismissed RORs (Assistance feature)
    suggested_rors }o--|| resources : "for resource"
    dismissed_rors }o--o| users : "dismissed by"
```

## Homepage news constraints

- `news_publication_shape` (CHECK): regular news have no start or end and cannot be scheduled; temporary news require both dates with `ends_at > starts_at`. All rows require `is_scheduled IN (0, 1)` and `revision > 0`; an archived row cannot remain scheduled.
- `news_schedule_lookup` is a non-unique index on `(kind, is_scheduled, archived_at, starts_at, ends_at)`.
- `homepage_news_singleton` (CHECK) requires `id = 1 AND revision > 0`. Together with the primary key, this permits at most one selection row. The data migration initializes that row with a non-null reference to the original announcement.
- Both nullable user references use `ON DELETE SET NULL`. The required active-news reference uses `ON DELETE RESTRICT`; deleting the selected news is prohibited.
- The application enforces the selection of non-archived regular news and prevents overlapping scheduled intervals while holding the selection-row lock. These are application rules, not additional database constraints. Display intervals use an inclusive start and exclusive end.
