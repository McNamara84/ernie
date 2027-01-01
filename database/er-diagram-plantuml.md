# ERNIE Database ER Diagram (PlantUML)

[Download or build the full PlantUML SVG](../docs/local-development.md#database-er-diagrams).

```plantuml
@startuml ERNIE_ER_Diagram

!theme plain
skinparam linetype ortho
skinparam roundcorner 5
skinparam classFontSize 11
skinparam classAttributeFontSize 10

hide circle
hide methods

' ==========================================================================
' LOOKUP TABLES (DataCite Controlled Vocabularies)
' ==========================================================================

entity "resource_types" as resource_types {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR
    * slug : VARCHAR <<UK>>
    description : TEXT
    * is_active : BOOLEAN
    * is_elmo_active : BOOLEAN
    * is_elmo_msl_active : BOOLEAN = true
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "title_types" as title_types {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR
    * slug : VARCHAR <<UK>>
    * is_active : BOOLEAN
    * is_elmo_active : BOOLEAN
    * is_elmo_msl_active : BOOLEAN = true
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "date_types" as date_types {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR
    * slug : VARCHAR <<UK>>
    * is_active : BOOLEAN
    * is_elmo_active : BOOLEAN = true
    * is_elmo_msl_active : BOOLEAN = true
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "description_types" as description_types {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR
    * slug : VARCHAR <<UK>>
    * is_active : BOOLEAN
    * is_elmo_active : BOOLEAN
    * is_elmo_msl_active : BOOLEAN = true
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "contributor_types" as contributor_types {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR
    * slug : VARCHAR <<UK>>
    * category : VARCHAR(20) = 'both'
    * is_active : BOOLEAN
    * is_elmo_active : BOOLEAN
    * is_elmo_msl_active : BOOLEAN = true
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "identifier_types" as identifier_types {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR
    * slug : VARCHAR <<UK>>
    description : TEXT //nullable, official DataCite 4.7 definition//
    * is_active : BOOLEAN
    * is_elmo_active : BOOLEAN
    * is_elmo_msl_active : BOOLEAN = true
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "identifier_type_patterns" as identifier_type_patterns {
    * **id** : BIGINT <<PK>>
    --
    * identifier_type_id : BIGINT <<FK>>
    * type : ENUM //validation|detection//
    * pattern : VARCHAR(500)
    * is_active : BOOLEAN
    * priority : SMALLINT
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "relation_types" as relation_types {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR
    * slug : VARCHAR <<UK>>
    description : TEXT //nullable, official DataCite 4.7 definition//
    * is_active : BOOLEAN
    * is_elmo_active : BOOLEAN
    * is_elmo_msl_active : BOOLEAN = true
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "funder_identifier_types" as funder_identifier_types {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR
    * slug : VARCHAR <<UK>>
    * is_active : BOOLEAN
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "languages" as languages {
    * **id** : BIGINT <<PK>>
    --
    * code : VARCHAR(10) <<UK>> //ISO 639-1//
    * name : VARCHAR
    * active : BOOLEAN
    * elmo_active : BOOLEAN
    * elmo_msl_active : BOOLEAN = true
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "rights" as rights {
    * **id** : BIGINT <<PK>>
    --
    * identifier : VARCHAR <<UK>> //SPDX//
    * name : VARCHAR
    uri : VARCHAR
    scheme_uri : VARCHAR
    * is_active : BOOLEAN
    * is_elmo_active : BOOLEAN
    * is_elmo_msl_active : BOOLEAN = true
    * usage_count : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "publishers" as publishers {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR <<UK>>
    identifier : VARCHAR
    identifier_scheme : VARCHAR
    scheme_uri : VARCHAR
    * language : VARCHAR = 'en'
    * is_default : BOOLEAN = false
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

' ==========================================================================
' ENTITY TABLES
' ==========================================================================

entity "persons" as persons {
    * **id** : BIGINT <<PK>>
    --
    * family_name : VARCHAR
    given_name : VARCHAR
    name_identifier : VARCHAR(512) <<UK>> //ORCID URL//
    name_identifier_scheme : VARCHAR(50)
    scheme_uri : VARCHAR(512)
    orcid_verified_at : TIMESTAMP
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "institutions" as institutions {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR
    name_identifier : VARCHAR(512) //ROR URL//
    name_identifier_scheme : VARCHAR(50)
    scheme_uri : VARCHAR(512)
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "users" as users {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR
    * email : VARCHAR <<UK>>
    email_verified_at : TIMESTAMP
    pending_email : VARCHAR(255) <<nullable>>
    email_change_hash : VARCHAR(64) <<nullable>>
    email_change_expires_at : TIMESTAMP <<nullable>>
    * password : VARCHAR
    password_set_at : TIMESTAMP
    * session_revision : BIGINT UNSIGNED = 0
    remember_token : VARCHAR
    * font_size_preference : VARCHAR = 'regular'
    curation_accordion_open_items : JSON <<nullable>>
    assistance_collapsed_assistant_ids : JSON <<nullable>>
    * role : VARCHAR = 'curator'
    * is_active : BOOLEAN = true
    deactivated_at : TIMESTAMP
    deactivated_by : BIGINT <<FK>>
    last_seen_at : TIMESTAMP //nullable//
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "content_metadata_import_rows" as content_metadata_import_rows {
    * **id** : UUID <<PK>> //opaque single-use import key//
    --
    user_id : BIGINT UNSIGNED <<FK>> <<INDEX>> //nullable; MySQL FK index; cascade on user deletion//
    * kind : VARCHAR(6) //format or size//
    * payload : JSON //original imported row//
    * expires_at : TIMESTAMP <<INDEX>>
}
' content_metadata_import_rows indexes: primary(id), MySQL FK index(user_id), index(expires_at).
' Evidence expires after 24 hours and is consumed in the resource creation transaction.
' No created_at/updated_at columns.

entity "guided_tours" as guided_tours {
    * **id** : BIGINT <<PK>>
    --
    * key : VARCHAR(150)
    * version : INT
    * name : VARCHAR(255)
    description : TEXT <<nullable>>
    * start_route : VARCHAR(120)
    * target_roles : JSON
    * is_active : BOOLEAN = true
    * auto_assign : BOOLEAN = true
    created_by : BIGINT <<FK>> <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}
' guided_tours indexes: unique(key, version), index(is_active, auto_assign), index(start_route, is_active)

entity "user_guided_tour_assignments" as user_guided_tour_assignments {
    * **id** : BIGINT <<PK>>
    --
    * user_id : BIGINT <<FK>>
    * guided_tour_id : BIGINT <<FK>>
    * status : VARCHAR(32)
    * assignment_source : VARCHAR(32)
    assigned_by : BIGINT <<FK>> <<nullable>>
    assigned_at : TIMESTAMP <<nullable>>
    started_at : TIMESTAMP <<nullable>>
    completed_at : TIMESTAMP <<nullable>>
    last_triggered_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "password_reset_tokens" as password_reset_tokens {
    * **email** : VARCHAR <<PK>>
    --
    * token : VARCHAR
    created_at : TIMESTAMP
    expires_at : TIMESTAMP <<nullable>>
}

entity "sessions" as sessions {
    * **id** : VARCHAR <<PK>>
    --
    user_id : BIGINT //indexed, no FK//
    ip_address : VARCHAR(45)
    user_agent : TEXT
    * payload : LONGTEXT
    * last_activity : INT
}

' ==========================================================================
' MAIN RESOURCE TABLE
' ==========================================================================

entity "resources" as resources {
    * **id** : BIGINT <<PK>>
    --
    doi : VARCHAR <<UK>> //DataCite #1//
    * identifier_type : VARCHAR(50) = 'DOI'
    publisher_id : BIGINT <<FK>>
    community_id : BIGINT <<FK>> <<nullable>>
    publication_year : SMALLINT //DataCite #5//
    resource_type_id : BIGINT <<FK>> //nullable//
    access_level : VARCHAR(32) <<nullable>> //indexed//
    version : VARCHAR(50) //DataCite #15//
    language_id : BIGINT <<FK>>
    created_by_user_id : BIGINT <<FK>>
    updated_by_user_id : BIGINT <<FK>>
    legacy_source : VARCHAR(50) <<nullable>>
    legacy_source_id : BIGINT <<nullable>>
    legacy_source_status : VARCHAR(50) <<nullable>>
    legacy_description_breaks_normalized_at : TIMESTAMP <<nullable>>
    * force_review_status : BOOLEAN = false
    workflow_status_override : VARCHAR(20) <<nullable>> //indexed//
    embargo_registration_started_at : TIMESTAMP <<nullable>>
    embargo_registration_prefix : VARCHAR(64) <<nullable>>
    embargo_registration_access_level : VARCHAR(32) <<nullable>>
    * data_embargo_sync_pending : BOOLEAN = false
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "resource_datacite_sources" as resource_datacite_sources {
    * **resource_id** : BIGINT UNSIGNED <<PK, FK>> //resources.id, ON DELETE CASCADE//
    --
    * revision : VARCHAR(16)
    * source_xml : LONGTEXT //retained DataCite XML//
    * baseline_xml : LONGTEXT //last editor projection//
}

entity "data_embargo_notifications" as data_embargo_notifications {
    * **id** : BIGINT <<PK>>
    * resource_id : BIGINT <<FK>>
    * available_date : DATE
    * status : VARCHAR(24)
    claimed_at : TIMESTAMP <<nullable>>
    sent_at : TIMESTAMP <<nullable>>
    last_error : TEXT <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
    --
    UNIQUE(resource_id, available_date)
    INDEX(status, created_at)
}
resources ||--o{ data_embargo_notifications

entity "resource_listing_projections" as resource_listing_projections {
    * **resource_id** : BIGINT <<PK, FK>>
    --
    * is_igsn : BOOLEAN = false
    * has_spdx_license : BOOLEAN = false //indexed//
    * workflow_status : VARCHAR(16)
    * workflow_status_rank : TINYINT //indexed sort//
    * is_dashboard_draft : BOOLEAN
    resource_type_id : BIGINT <<nullable>> //indexed//
    resource_type_slug : VARCHAR <<nullable>>
    * resource_type_sort : VARCHAR //indexed sort//
    community_id : BIGINT <<nullable>> //indexed//
    curator_user_id : BIGINT <<nullable>> //indexed//
    * curator_name : VARCHAR //indexed sort//
    publication_year : SMALLINT <<nullable>> //indexed//
    * sort_year : SMALLINT //indexed sort//
    * sort_doi : VARCHAR //indexed sort//
    * main_title : VARCHAR(1000)
    * main_title_sort : VARCHAR(512) //indexed prefix//
    * first_creator_sort : VARCHAR //indexed sort//
    * created_sort : VARCHAR(40) //indexed//
    * updated_sort : VARCHAR(40) //indexed//
    * search_text : TEXT
    party_search_text : TEXT <<nullable>>
    party_name_search_text : TEXT <<nullable>>
    * curation_started : BOOLEAN = false
    * curation_progress : TINYINT = 0 //unsigned//
    * curation_manual_open : TINYINT = 8 //unsigned//
    * curation_open : BOOLEAN = false
    curation_activity_at : TIMESTAMP <<nullable>>
    curation_published_at : TIMESTAMP <<nullable>>
    curation_waiting_since : TIMESTAMP <<nullable>>
    * curation_needs_help : BOOLEAN = false
    curation_deadline : DATE <<nullable>>
    curation_contact : TEXT <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}
' resource_listing_projections curation_activity_sort: index(curation_started, workflow_status, curation_activity_at, resource_id)
' resource_listing_projections curation_deadline_sort: index(curation_started, curation_deadline, resource_id)
' resource_listing_projections curation_progress_sort: index(curation_started, curation_progress, resource_id)

entity "resource_party_name_terms" as resource_party_name_terms {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>> //indexed, cascade delete//
    * term : TEXT //normalized public party name//
}

' Derived current contact variants from creators and contact contributors.
entity "resource_contact_points" as resource_contact_points {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>> //indexed, cascade delete//
    * identity_key : VARCHAR(64)
    * variant_key : CHAR(64)
    orcid : VARCHAR(19) <<nullable>>
    * display_name : VARCHAR(1000)
    email : VARCHAR(255) <<nullable>>
    email_normalized : VARCHAR(255) <<nullable>>
    * name_sort : VARCHAR(1000)
}
' resource_contact_points contact_resource_variant_unique: unique(resource_id, variant_key)
' resource_contact_points contact_variant_resource_index: index(variant_key, resource_id)
' resource_contact_points contact_identity_variant_index: index(identity_key, variant_key)

' RESOURCE CURATION WORKFLOW

entity "resource_curation_states" as resource_curation_states {
    * **resource_id** : BIGINT <<PK, FK>> //unsigned, CASCADE on delete//
    --
    started_by : BIGINT <<FK>> <<nullable>> //unsigned, SET NULL on delete//
    * start_source : VARCHAR(30)
    * started_at : TIMESTAMP
    * checklist_version : INT = 1 //unsigned//
    lead_curator_id : BIGINT <<FK>> <<nullable>> //unsigned, SET NULL on delete//
    waiting_for : VARCHAR(20) <<nullable>>
    waiting_text : TEXT <<nullable>>
    waiting_since : TIMESTAMP <<nullable>>
    needs_help_text : TEXT <<nullable>>
    deadline : DATE <<nullable>>
    deadline_reason : TEXT <<nullable>>
    * last_activity_at : TIMESTAMP
    * revision : BIGINT = 0 //unsigned//
}

entity "resource_curators" as resource_curators {
    * **id** : BIGINT <<PK>> //unsigned//
    --
    * resource_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
    * user_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
    assigned_by : BIGINT <<FK>> <<nullable>> //unsigned, SET NULL on delete//
    * assigned_at : TIMESTAMP
}
' resource_curators unique(resource_id, user_id)
' resource_curators index(user_id, resource_id)

entity "resource_checklist_items" as resource_checklist_items {
    * **id** : BIGINT <<PK>> //unsigned//
    --
    * resource_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
    * item_key : VARCHAR(80)
    * state : VARCHAR(20)
    reason : TEXT <<nullable>>
    changed_by : BIGINT <<FK>> <<nullable>> //unsigned, SET NULL on delete//
    changed_by_name : VARCHAR(255) <<nullable>>
    * changed_at : TIMESTAMP
    * revision : BIGINT = 0 //unsigned//
}
' resource_checklist_items unique(resource_id, item_key)

entity "resource_curation_events" as resource_curation_events {
    * **id** : BIGINT <<PK>> //unsigned//
    --
    * resource_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
    * type : VARCHAR(60)
    user_id : BIGINT <<FK>> <<nullable>> //unsigned, SET NULL on delete//
    * actor_name : VARCHAR(255)
    * payload : JSON
    body : TEXT <<nullable>>
    * revision : BIGINT = 0 //unsigned//
    * created_at : TIMESTAMP
    edited_at : TIMESTAMP <<nullable>>
    deleted_at : TIMESTAMP <<nullable>>
}
' resource_curation_events curation_event_cursor: index(resource_id, created_at, id)
' resource_curation_events curation_event_type: index(resource_id, type, id)

entity "resource_review_link_dispatches" as resource_review_link_dispatches {
    * **id** : BIGINT <<PK>> //unsigned//
    --
    * resource_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
    * operation_id : CHAR(36)
    * kind : VARCHAR(20)
    sent_by : BIGINT <<FK>> <<nullable>> //unsigned, SET NULL on delete//
    * queued_at : TIMESTAMP
    * queued_recipients : INT //unsigned//
    queued_recipient_keys : JSON <<nullable>>
    * skipped_recipients : INT = 0 //unsigned//
}
' resource_review_link_dispatches curation_dispatch_operation: unique(resource_id, operation_id)

entity "resource_doi_registration_evidence" as resource_doi_registration_evidence {
    * **id** : BIGINT <<PK>> //unsigned//
    --
    * resource_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
    * doi : VARCHAR(255)
    * environment : VARCHAR(20)
    * state : VARCHAR(20)
    * source : VARCHAR(30)
    * confirmed_at : TIMESTAMP
}
' resource_doi_registration_evidence curation_registration_identity: unique(resource_id, doi, environment)

entity "resource_data_locations" as resource_data_locations {
    * **id** : BIGINT <<PK>> //unsigned//
    --
    * resource_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
    * type : VARCHAR(30)
    * location : TEXT
    created_by : BIGINT <<FK>> <<nullable>> //unsigned, SET NULL on delete//
    * revision : BIGINT = 0 //unsigned//
    created_at : TIMESTAMP <<nullable>>
    updated_at : TIMESTAMP <<nullable>>
}

entity "resource_curation_mentions" as resource_curation_mentions {
    * **id** : BIGINT <<PK>> //unsigned//
    --
    * event_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
    * user_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
}
' resource_curation_mentions unique(event_id, user_id)

entity "resource_curation_notifications" as resource_curation_notifications {
    * **id** : BIGINT <<PK>> //unsigned//
    --
    * event_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
    * user_id : BIGINT <<FK>> //unsigned, CASCADE on delete//
    * type : VARCHAR(30)
    queued_at : TIMESTAMP <<nullable>>
}
' resource_curation_notifications curation_notification_unique: unique(event_id, user_id, type)

' ==========================================================================
' RESOURCE RELATIONSHIP TABLES
' ==========================================================================

entity "titles" as titles {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * title_type_id : BIGINT <<FK>>
    * value : VARCHAR(1000)
    language : VARCHAR(10) //xml:lang//
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "resource_creators" as resource_creators {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * creatorable_type : VARCHAR //Person|Institution//
    * creatorable_id : BIGINT
    * position : INT = 0
    * keep_separate_in_editor : BOOLEAN = false
    * is_contact : BOOLEAN = false
    email : VARCHAR
    website : VARCHAR
    name_snapshot : VARCHAR //nullable, resource-specific creator name//
    given_name_snapshot : VARCHAR //nullable, Person only//
    family_name_snapshot : VARCHAR //nullable, Person only//
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "resource_contributors" as resource_contributors {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * contributorable_type : VARCHAR //Person|Institution//
    * contributorable_id : BIGINT
    * position : INT = 0
    email : VARCHAR //nullable, Contact Person only//
    website : VARCHAR //nullable, Contact Person only//
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "resource_contributor_contributor_type" as rc_ct {
    * **id** : BIGINT <<PK>>
    --
    * resource_contributor_id : BIGINT <<FK>>
    * contributor_type_id : BIGINT <<FK>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "affiliations" as affiliations {
    * **id** : BIGINT <<PK>>
    --
    * affiliatable_type : VARCHAR //Creator|Contributor//
    * affiliatable_id : BIGINT
    * name : TEXT
    identifier : VARCHAR(512) //ROR URL//
    identifier_scheme : VARCHAR(50)
    scheme_uri : VARCHAR(512)
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "subjects" as subjects {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * value : VARCHAR
    * language : VARCHAR(10) = 'en'
    subject_scheme : VARCHAR //GCMD, MSL, etc.//
    scheme_uri : VARCHAR(512)
    value_uri : VARCHAR(512)
    classification_code : VARCHAR
    breadcrumb_path : TEXT
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "dates" as dates {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * date_type_id : BIGINT <<FK>>
    date_value : VARCHAR(35) //ISO 8601 datetime//
    start_date : VARCHAR(35)
    end_date : VARCHAR(35)
    date_information : VARCHAR
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "descriptions" as descriptions {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * description_type_id : BIGINT <<FK>>
    * value : TEXT
    landing_page_html : LONGTEXT
    language : VARCHAR(35) //BCP 47 language tag//
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "geo_locations" as geo_locations {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    geo_type : VARCHAR(10) //point/box/polygon//
    place : TEXT
    start_date : VARCHAR(10) <<nullable>> //YYYY/YYYY-MM/YYYY-MM-DD//
    end_date : VARCHAR(10) <<nullable>> //YYYY/YYYY-MM/YYYY-MM-DD//
    temporal_mode : VARCHAR(8) <<nullable>> //instant/interval//
    start_time : VARCHAR(8) <<nullable>> //HH:MM[:SS]//
    end_time : VARCHAR(8) <<nullable>> //HH:MM[:SS]//
    timezone : VARCHAR(100) <<nullable>>
    position : INT = 0 <<IDX(resource_id, position)>>
    location_type : VARCHAR(100)
    location_description : TEXT
    locality_description : TEXT
    country : VARCHAR(255)
    province : VARCHAR(255)
    county : VARCHAR(255)
    city : VARCHAR(255)
    point_longitude : DECIMAL(11,8)
    point_latitude : DECIMAL(10,8)
    elevation : DECIMAL(10,2)
    elevation_unit : VARCHAR(50)
    west_bound_longitude : DECIMAL(11,8)
    east_bound_longitude : DECIMAL(11,8)
    south_bound_latitude : DECIMAL(10,8)
    north_bound_latitude : DECIMAL(10,8)
    polygon_points : JSON
    in_polygon_point_longitude : DECIMAL(11,8)
    in_polygon_point_latitude : DECIMAL(10,8)
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "related_identifiers" as related_identifiers {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * identifier : VARCHAR(2183)
    * identifier_type_id : BIGINT <<FK>>
    * relation_type_id : BIGINT <<FK>>
    relation_type_information : VARCHAR //DataCite 4.7//
    citation_label : MEDIUMTEXT
    citation_label_parts : JSON <<nullable>>
    source : VARCHAR(100) <<nullable>>
    resource_type_general : VARCHAR(100) <<nullable>>
    related_metadata_scheme : VARCHAR
    scheme_uri : VARCHAR(512)
    scheme_type : VARCHAR(100)
    * position : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

' DataCite 4.7 relatedItem — inline citation metadata
entity "related_items" as related_items {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * related_item_type : VARCHAR(64) //DataCite resourceTypeGeneral (PascalCase)//
    * relation_type_id : BIGINT <<FK>>
    relation_type_information : TEXT //nullable//
    publication_year : SMALLINT
    volume : VARCHAR(64)
    issue : VARCHAR(64)
    number : VARCHAR(64)
    number_type : VARCHAR(32) //Article|Chapter|Report|Other//
    first_page : VARCHAR(32)
    last_page : VARCHAR(32)
    publisher : VARCHAR(255)
    edition : VARCHAR(255)
    identifier : VARCHAR(2183)
    identifier_type : VARCHAR(32)
    related_metadata_scheme : VARCHAR
    scheme_uri : VARCHAR(512)
    scheme_type : VARCHAR(100)
    * position : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "related_item_titles" as related_item_titles {
    * **id** : BIGINT <<PK>>
    --
    * related_item_id : BIGINT <<FK>>
    * title : VARCHAR(512)
    * title_type : VARCHAR(32) //MainTitle|Subtitle|TranslatedTitle|AlternativeTitle//
    language : VARCHAR(8)
    * position : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "related_item_creators" as related_item_creators {
    * **id** : BIGINT <<PK>>
    --
    * related_item_id : BIGINT <<FK>>
    * name_type : VARCHAR(16) = 'Personal'
    * name : VARCHAR(255)
    given_name : VARCHAR(255)
    family_name : VARCHAR(255)
    name_identifier : VARCHAR(255)
    name_identifier_scheme : VARCHAR(32)
    scheme_uri : VARCHAR(255)
    * position : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "related_item_creator_affiliations" as related_item_creator_affiliations {
    * **id** : BIGINT <<PK>>
    --
    * related_item_creator_id : BIGINT <<FK>>
    * name : VARCHAR(255)
    affiliation_identifier : VARCHAR(255)
    scheme : VARCHAR(32)
    scheme_uri : VARCHAR(255)
    * position : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "related_item_contributors" as related_item_contributors {
    * **id** : BIGINT <<PK>>
    --
    * related_item_id : BIGINT <<FK>>
    * contributor_type : VARCHAR(64)
    * name_type : VARCHAR(16) = 'Personal'
    * name : VARCHAR(255)
    given_name : VARCHAR(255)
    family_name : VARCHAR(255)
    name_identifier : VARCHAR(255)
    name_identifier_scheme : VARCHAR(32)
    scheme_uri : VARCHAR(255)
    * position : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "related_item_contributor_affiliations" as related_item_contributor_affiliations {
    * **id** : BIGINT <<PK>>
    --
    * related_item_contributor_id : BIGINT <<FK>>
    * name : VARCHAR(255)
    affiliation_identifier : VARCHAR(255)
    scheme : VARCHAR(32)
    scheme_uri : VARCHAR(255)
    * position : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "funding_references" as funding_references {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * funder_name : VARCHAR
    funder_identifier : VARCHAR(512) //ROR URL//
    funder_identifier_type_id : BIGINT <<FK>>
    scheme_uri : VARCHAR(512)
    award_number : VARCHAR
    award_uri : VARCHAR(512)
    award_title : TEXT
    * position : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "resource_rights" as resource_rights {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    rights_id : BIGINT <<FK>> <<nullable>> //optional catalog link//
    rights_text : TEXT <<nullable>> //imported DataCite rights//
    rights_uri : VARCHAR(512) <<nullable>>
    rights_identifier : VARCHAR(255) <<nullable>>
    rights_identifier_scheme : VARCHAR(100) <<nullable>>
    scheme_uri : VARCHAR(512) <<nullable>>
    language : VARCHAR(10) <<nullable>>
    source : VARCHAR(100) <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "sizes" as sizes {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    numeric_value : DECIMAL(20,4)
    unit : VARCHAR(255)
    type : VARCHAR(100)
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "formats" as formats {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * value : VARCHAR //MIME type//
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "resource_assessments" as resource_assessments {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>> <<UK>> //1:1//
    * status : VARCHAR(32)
    total_score : DECIMAL(6,2)
    assessed_identifier : VARCHAR(255)
    error_message : TEXT
    payload : JSON
    assessed_at : TIMESTAMP
    assessment_started_at : TIMESTAMP(6) //nullable, result ordering//
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "resource_assessment_refreshes" as resource_assessment_refreshes {
    * **resource_id** : BIGINT <<PK>> <<FK>> //1:1, cascade delete//
    --
    * status : VARCHAR(20) <<IDX>>
    * generation : INT UNSIGNED = 1
    claim_token : UUID <<nullable>>
    queue_job_id : BIGINT UNSIGNED <<nullable>> //queued database job ID//
    * attempts : SMALLINT UNSIGNED = 0
    * service_attempts : SMALLINT UNSIGNED = 0
    * requested_at : TIMESTAMP(6) //publication ordering//
    available_at : TIMESTAMP <<nullable>> <<IDX>>
    lease_expires_at : TIMESTAMP <<nullable>> <<IDX>>
    completed_at : TIMESTAMP <<nullable>>
    last_error : TEXT <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "assessment_runs" as assessment_runs {
    * **id** : UUID <<PK>>
    --
    * scope : VARCHAR(20)
    * status : VARCHAR(30)
    active_scope : VARCHAR(20) <<UK>> <<nullable>>
    initiated_by_user_id : BIGINT <<FK>> <<nullable>>
    last_controlled_by_user_id : BIGINT <<FK>> <<nullable>>
    * fuji_base_url : VARCHAR(500)
    metric_version : VARCHAR(100) <<nullable>>
    * use_datacite : BOOLEAN
    * use_github : BOOLEAN
    * use_headless : BOOLEAN = false
    * concurrency : TINYINT UNSIGNED = 2
    * requests_per_minute : SMALLINT UNSIGNED = 80
    * snapshot_max_resource_id : BIGINT UNSIGNED = 0
    * preparation_cursor : BIGINT UNSIGNED = 0
    * total : INT UNSIGNED = 0
    * processed : INT UNSIGNED = 0
    * assessed : INT UNSIGNED = 0
    * failed : INT UNSIGNED = 0
    * skipped : INT UNSIGNED = 0
    * pending : INT UNSIGNED = 0
    pause_reason : TEXT <<nullable>>
    last_error : TEXT <<nullable>>
    started_at : TIMESTAMP <<nullable>>
    prepared_at : TIMESTAMP <<nullable>>
    paused_at : TIMESTAMP <<nullable>>
    cancelled_at : TIMESTAMP <<nullable>>
    completed_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "assessment_run_items" as assessment_run_items {
    * **id** : BIGINT <<PK>>
    --
    * run_id : UUID <<FK>>
    resource_id : BIGINT <<FK>> <<nullable>>
    identifier : VARCHAR(255) <<nullable>>
    * status : VARCHAR(30)
    * attempts : SMALLINT UNSIGNED = 0
    last_http_status : SMALLINT UNSIGNED <<nullable>>
    error_message : TEXT <<nullable>>
    available_at : TIMESTAMP <<nullable>>
    processing_started_at : TIMESTAMP <<nullable>>
    lease_expires_at : TIMESTAMP <<nullable>>
    processed_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}
' assessment_run_items unique(run_id, resource_id)

entity "alternate_identifiers" as alternate_identifiers {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * value : VARCHAR
    * type : VARCHAR
    * position : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

' ==========================================================================
' APPLICATION-SPECIFIC TABLES
' ==========================================================================

entity "database_dump_exports" as database_dump_exports {
    * **id** : UUID <<PK>>
    --
    * user_id : BIGINT <<FK>>
    * target_key : VARCHAR(50)
    * target_label : VARCHAR(100)
    * connection_name : VARCHAR(100)
    * database_name : VARCHAR(255)
    * status : VARCHAR(30)
    * disk : VARCHAR(50)
    path : VARCHAR(500) <<nullable>>
    filename : VARCHAR(255) <<nullable>>
    size_bytes : BIGINT <<nullable>>
    sha256 : VARCHAR(64) <<nullable>>
    server_version : VARCHAR(255) <<nullable>>
    dump_client : VARCHAR(255) <<nullable>>
    dump_options : JSON <<nullable>>
    requested_at : TIMESTAMP <<nullable>>
    started_at : TIMESTAMP <<nullable>>
    finished_at : TIMESTAMP <<nullable>>
    expires_at : TIMESTAMP <<nullable>>
    error_message : TEXT <<nullable>>
    * download_count : INT = 0
    last_downloaded_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}
' database_dump_exports indexes: index(status), index(requested_at), index(expires_at), index(user_id, status), index(target_key, requested_at)

entity "database_dump_downloads" as database_dump_downloads {
    * **id** : BIGINT <<PK>>
    --
    * database_dump_export_id : UUID <<FK>>
    * user_id : BIGINT <<FK>>
    ip_address : VARCHAR(45) <<nullable>>
    user_agent : TEXT <<nullable>>
    * downloaded_at : TIMESTAMP = CURRENT_TIMESTAMP
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}
' database_dump_downloads indexes: index(database_dump_export_id, downloaded_at)

entity "landing_page_templates" as landing_page_templates {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR <<UK>>
    * slug : VARCHAR <<UK>>
    * is_default : BOOLEAN = false
    * template_type : VARCHAR(32) = 'resource' //resource|igsn//
    logo_path : VARCHAR
    logo_filename : VARCHAR
    * right_column_order : JSON
    * left_column_order : JSON
    hidden_sections : JSON //Hidden DOI and IGSN modules, including Usage//
    * creator_display_limit : SMALLINT = 50
    * contributor_display_limit : SMALLINT = 50
    * citation_author_display_limit : SMALLINT = 50
    * show_missing_values : BOOLEAN = true //N/A for missing IGSN metadata//
    created_by : BIGINT <<FK>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "landing_page_template_date_type_exclusions" as landing_page_template_date_type_exclusions {
    * **landing_page_template_id** : BIGINT <<PK, FK>>
    * **date_type_id** : BIGINT <<PK, FK>>
}

entity "landing_page_template_relation_type_exclusions" as landing_page_template_relation_type_exclusions {
    * **landing_page_template_id** : BIGINT <<PK, FK>>
    * **relation_type_id** : BIGINT <<PK, FK>>
}

entity "landing_pages" as landing_pages {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>> <<UK>> //1:1; cascade delete//
    doi_prefix : VARCHAR
    * slug : VARCHAR
    * template : VARCHAR(50) = 'default_gfz'
    landing_page_template_id : BIGINT <<FK>>
    ftp_url : VARCHAR(2048)
    primary_download_label : VARCHAR(255) <<nullable>>
    ftp_format_id : BIGINT <<FK>> <<nullable>>
    ftp_size_id : BIGINT <<FK>> <<nullable>>
    * downloads_unavailable : BOOLEAN = false
    external_domain_id : BIGINT <<FK>>
    external_path : VARCHAR(2048)
    * is_published : BOOLEAN = false
    * manual_review : BOOLEAN = false
    * manual_draft : BOOLEAN = false
    preview_token : VARCHAR(64) <<UK>>
    published_at : TIMESTAMP
    * is_tombstone : BOOLEAN = false //indexed//
    tombstone_reason : VARCHAR(40) <<nullable>>
    tombstone_statement : TEXT <<nullable>>
    tombstoned_at : TIMESTAMP <<nullable>>
    tombstoned_by_user_id : BIGINT <<FK>> <<nullable>> //null on user deletion//
    * tombstone_revision : INT UNSIGNED = 0
    * view_count : INT = 0
    last_viewed_at : TIMESTAMP
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "resource_tombstone_transitions" as resource_tombstone_transitions {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>> //cascade delete//
    user_id : BIGINT <<FK>> <<nullable>> //null on user deletion//
    activity_actor : JSON <<nullable>> //initiator identity snapshot//
    * revision : INT UNSIGNED
    * action : VARCHAR(30)
    reason : VARCHAR(40) <<nullable>>
    statement : TEXT <<nullable>>
    snapshot : JSON <<nullable>>
    * doi : VARCHAR
    * test_mode : BOOLEAN
    previous_state : VARCHAR(20) <<nullable>>
    previous_url : TEXT <<nullable>>
    * target_state : VARCHAR(20)
    * target_url : TEXT
    * status : VARCHAR(20) = 'pending'
    * attempts : SMALLINT UNSIGNED = 0
    available_at : TIMESTAMP <<nullable>>
    completed_at : TIMESTAMP <<nullable>>
    last_error : TEXT <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
    --
    UNIQUE(resource_id, revision)
    INDEX(status, available_at)
}

entity "landing_page_files" as landing_page_files {
    * **id** : BIGINT <<PK>>
    --
    * landing_page_id : BIGINT <<FK>>
    * url : VARCHAR(2048)
    label : VARCHAR(255) <<nullable>>
    format_id : BIGINT <<FK>> <<nullable>>
    size_id : BIGINT <<FK>> <<nullable>>
    * position : SMALLINT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "landing_page_links" as landing_page_links {
    * **id** : BIGINT <<PK>>
    --
    * landing_page_id : BIGINT <<FK>>
    * url : VARCHAR(2048)
    * label : VARCHAR(255)
    format_id : BIGINT <<FK>> <<nullable>>
    size_id : BIGINT <<FK>> <<nullable>>
    * position : SMALLINT = 0 <<UK(landing_page_id, position)>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

' COUNTER usage, collected only after explicit activation.
entity "usage_list_versions" as usage_list_versions {
    * **id** : BIGINT <<PK>>
    --
    * checksum : CHAR(64) <<UK>>
    * rules : JSON
    * sources : JSON
    * created_at : TIMESTAMP
}

entity "usage_tracking_state" as usage_tracking_state {
    * **id** : TINYINT <<PK>> //Singleton, id 1//
    --
    started_at : TIMESTAMP(6) //Permanent activation boundary//
    * paused : BOOLEAN = false
    paused_at : TIMESTAMP(6)
    list_version_id : BIGINT <<FK>> //Active classification version//
    * metrics_revision : BIGINT UNSIGNED = 0
    last_aggregated_at : TIMESTAMP
    data_through : DATE
}

entity "usage_aggregation_days" as usage_aggregation_days {
    * **day** : DATE <<PK>>
    --
    finalized_at : TIMESTAMP
    * incomplete : BOOLEAN = false
}

entity "usage_events" as usage_events {
    * **id** : BIGINT <<PK>>
    --
    * landing_page_id : BIGINT <<FK>> //Cascade delete//
    * event_type : VARCHAR(16) //investigation or request//
    * access_method : VARCHAR(8) //Regular or Machine//
    * session_hash : CHAR(64) //Pseudonymous hourly session//
    * target_hash : CHAR(64)
    * day : DATE <<INDEX>>
    * occurred_at_ms : BIGINT UNSIGNED
    * list_version_id : BIGINT <<FK>>
}
' usage_events index(day, landing_page_id, access_method)

entity "usage_search_events" as usage_search_events {
    * **id** : BIGINT <<PK>>
    --
    * portal_scope : VARCHAR(8) //doi or igsn//
    * normalized_term : TEXT
    * term_hash : CHAR(64)
    * access_method : VARCHAR(8) //Regular or Machine//
    * session_hash : CHAR(64) //Pseudonymous hourly session//
    * day : DATE <<INDEX>>
    * occurred_at_ms : BIGINT UNSIGNED
    * list_version_id : BIGINT <<FK>>
}

entity "usage_daily_metrics" as usage_daily_metrics {
    * **id** : BIGINT <<PK>>
    --
    * landing_page_id : BIGINT <<FK>> //Cascade delete//
    * day : DATE <<INDEX>>
    * access_method : VARCHAR(8) //Regular or Machine//
    * total_investigations : BIGINT UNSIGNED
    * unique_investigations : BIGINT UNSIGNED
    total_requests : BIGINT UNSIGNED //NULL for IGSNs//
    unique_requests : BIGINT UNSIGNED //NULL for IGSNs//
}
' usage_daily_metrics unique(landing_page_id, day, access_method)

entity "usage_monthly_metrics" as usage_monthly_metrics {
    * **id** : BIGINT <<PK>>
    --
    * landing_page_id : BIGINT <<FK>> //Cascade delete//
    * month : DATE <<INDEX>> //First day of UTC month//
    * access_method : VARCHAR(8) //Regular or Machine//
    * total_investigations : BIGINT UNSIGNED
    * unique_investigations : BIGINT UNSIGNED
    total_requests : BIGINT UNSIGNED //NULL for IGSNs//
    unique_requests : BIGINT UNSIGNED //NULL for IGSNs//
}
' usage_monthly_metrics unique(landing_page_id, month, access_method)

entity "usage_search_daily_metrics" as usage_search_daily_metrics {
    * **id** : BIGINT <<PK>>
    --
    * day : DATE <<INDEX>>
    * portal_scope : VARCHAR(8) //doi or igsn//
    * normalized_term : TEXT
    * term_hash : CHAR(64)
    * access_method : VARCHAR(8) //Regular or Machine//
    * search_count : BIGINT UNSIGNED
}
' usage_search_daily_metrics unique(day, portal_scope, term_hash, access_method)
' Periods, hashes, and search scopes have no FK constraints.
' List versions are retained; deleting a landing page cascades only its events and resource metrics.

' landing_page_daily_statistics and portal_search_daily_statistics freeze at COUNTER activation.
entity "landing_page_daily_statistics" as landing_page_daily_statistics {
    * **id** : BIGINT <<PK>>
    --
    * landing_page_id : BIGINT <<FK>>
    * statistic_date : DATE <<UK(landing_page_id, statistic_date)>>
    * page_view_count : INT = 0
    * file_download_click_count : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "portal_search_daily_statistics" as portal_search_daily_statistics {
    * **id** : BIGINT <<PK>>
    --
    * statistic_date : DATE <<UK(statistic_date, normalized_term)>>
    * normalized_term : VARCHAR(255)
    * search_count : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "public_traffic_hourly_statistics" as public_traffic_hourly_statistics {
    * **id** : BIGINT <<PK>>
    --
    * bucket_started_at : TIMESTAMP <<UK>>
    * landing_page_unique_visitor_count : INT = 0
    * portal_unique_visitor_count : INT = 0
    * combined_unique_visitor_count : INT = 0
    * observed_minute_count : TINYINT = 0
    last_observed_minute_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "landing_page_domains" as landing_page_domains {
    * **id** : BIGINT <<PK>>
    --
    * domain : VARCHAR(768) <<UK>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

' Homepage news: dates are stored in UTC and edited in Europe/Berlin.
entity "news" as news {
    * **id** : BIGINT UNSIGNED <<PK>> //auto-increment//
    --
    * title : VARCHAR(255)
    * body_markdown : LONGTEXT //Markdown//
    * kind : VARCHAR(20) //regular or temporary//
    starts_at : DATETIME //nullable, UTC//
    ends_at : DATETIME //nullable, UTC, exclusive end//
    * is_scheduled : BOOLEAN = false
    archived_at : DATETIME //nullable, UTC//
    created_by_user_id : BIGINT UNSIGNED <<FK>> //nullable, ON DELETE SET NULL//
    updated_by_user_id : BIGINT UNSIGNED <<FK>> //nullable, ON DELETE SET NULL//
    * revision : INT = 1 //positive//
    created_at : DATETIME //nullable, UTC//
    updated_at : DATETIME //nullable, UTC//
}
' CHECK news_publication_shape and news_schedule_lookup are detailed below.

entity "homepage_news_state" as homepage_news_state {
    * **id** : INT <<PK>> //CHECK id = 1, no auto-increment//
    --
    * active_news_id : BIGINT UNSIGNED <<FK>> //ON DELETE RESTRICT//
    * revision : INT = 1 //positive//
    created_at : DATETIME //nullable, UTC//
    updated_at : DATETIME //nullable, UTC//
}
' CHECK homepage_news_singleton: id = 1 AND revision > 0.

entity "settings" as settings {
    * **id** : BIGINT <<PK>>
    --
    * key : VARCHAR <<UK>>
    value : TEXT
}

entity "contact_messages" as contact_messages {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    resource_creator_id : BIGINT <<FK>>
    resource_contributor_id : BIGINT <<FK>>
    repository_contact_type : VARCHAR(16) <<nullable>>
    * send_to_all : BOOLEAN = false
    * sender_name : VARCHAR
    * sender_email : VARCHAR
    * message : TEXT
    * copy_to_sender : BOOLEAN = false
    ip_address : VARCHAR(45)
    recipient_count : INT = 0
    delivered_recipient_count : INT = 0
    queued_at : TIMESTAMP
    sent_at : TIMESTAMP
    failed_at : TIMESTAMP
    failure_reason : TEXT
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "thesaurus_settings" as thesaurus_settings {
    * **id** : BIGINT <<PK>>
    --
    * type : VARCHAR <<UK>>
    * display_name : VARCHAR
    * is_active : BOOLEAN = true
    * is_elmo_active : BOOLEAN = true
    * is_elmo_msl_active : BOOLEAN = true
    version : VARCHAR //nullable//
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "right_resource_type_exclusions" as right_resource_type_exclusions {
    * **id** : BIGINT <<PK>>
    --
    * right_id : BIGINT <<FK>>
    * resource_type_id : BIGINT <<FK>>
    * editor : VARCHAR(16) = 'ernie'
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
    --
    UNIQUE(right_id, resource_type_id, editor) //unique_editor_exclusion//
}

' ==========================================================================
' PID SETTINGS & INSTRUMENTS (PID4INST)
' ==========================================================================

entity "pid_settings" as pid_settings {
    * **id** : BIGINT <<PK>>
    --
    * type : VARCHAR <<UK>>
    * display_name : VARCHAR
    * is_active : BOOLEAN = true
    * is_elmo_active : BOOLEAN = true
    * is_elmo_msl_active : BOOLEAN = true
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "resource_instruments" as resource_instruments {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * instrument_pid : VARCHAR(512)
    * instrument_pid_type : VARCHAR(50) = 'Handle'
    * instrument_name : VARCHAR(1024)
    * position : INT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

' ==========================================================================
' SYSTEM MONITORING TABLES
' ==========================================================================

entity "system_metric_samples" as system_metric_samples {
    * **id** : BIGINT <<PK>>
    --
    * recorded_at : TIMESTAMP <<UK>>
    cpu_usage_percent : DECIMAL(5,2) <<nullable>>
    * memory_usage_percent : DECIMAL(5,2)
    * memory_used_bytes : BIGINT <<unsigned>>
    * memory_total_bytes : BIGINT <<unsigned>>
    * cpu_total_ticks : BIGINT <<unsigned>>
    * cpu_idle_ticks : BIGINT <<unsigned>>
}

entity "background_job_records" as background_job_records {
    * **id** : BIGINT <<PK>>
    --
    * kind : VARCHAR(20)
    * type : VARCHAR(60)
    * name : VARCHAR(255)
    job_uuid : UUID <<UK>> <<nullable>>
    group_type : VARCHAR(60) <<nullable>>
    group_id : VARCHAR(36) <<nullable>>
    connection_name : VARCHAR(60) <<nullable>>
    queue : VARCHAR(100) <<nullable>>
    queue_job_id : BIGINT <<unsigned>> <<nullable>>
    * status : VARCHAR(20)
    * attempts : SMALLINT = 0
    max_tries : SMALLINT <<nullable>>
    processed : BIGINT <<unsigned>> <<nullable>>
    total : BIGINT <<unsigned>> <<nullable>>
    failed_items : BIGINT <<unsigned>> <<nullable>>
    progress_message : VARCHAR(255) <<nullable>>
    context : JSON <<nullable>>
    error_class : VARCHAR(255) <<nullable>>
    error_message : VARCHAR(1000) <<nullable>>
    initiated_by_user_id : BIGINT <<FK>> <<nullable>>
    controlled_by_user_id : BIGINT <<FK>> <<nullable>>
    queued_at : TIMESTAMP <<nullable>>
    started_at : TIMESTAMP <<nullable>>
    finished_at : TIMESTAMP <<nullable>>
    last_seen_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
    --
    UNIQUE(group_type, group_id)
}

' ==========================================================================
' COMMUNITY TABLES
' ==========================================================================

entity "communities" as communities {
    * **id** : BIGINT <<PK>>
    --
    * name : VARCHAR <<UK>>
    landing_page_template_id : BIGINT <<FK>> <<nullable>>
    igsn_landing_page_template_id : BIGINT <<FK>> <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "community_name_aliases" as community_name_aliases {
    * **id** : BIGINT <<PK>>
    --
    * community_id : BIGINT <<FK>>
    * name : VARCHAR
    * name_key : VARCHAR <<UK>>
}
' ==========================================================================
' LARAVEL FRAMEWORK TABLES
' ==========================================================================

entity "cache" as cache {
    * **key** : VARCHAR <<PK>>
    --
    * value : MEDIUMTEXT
    * expiration : INT
}

entity "cache_locks" as cache_locks {
    * **key** : VARCHAR <<PK>>
    --
    * owner : VARCHAR
    * expiration : INT
}

entity "jobs" as jobs {
    * **id** : BIGINT <<PK>>
    --
    * queue : VARCHAR
    * payload : LONGTEXT
    * attempts : TINYINT
    reserved_at : INT
    * available_at : INT
    * created_at : INT
}

entity "job_batches" as job_batches {
    * **id** : VARCHAR <<PK>>
    --
    * name : VARCHAR
    * total_jobs : INT
    * pending_jobs : INT
    * failed_jobs : INT
    * failed_job_ids : LONGTEXT
    options : MEDIUMTEXT
    cancelled_at : INT
    * created_at : INT
    finished_at : INT
}

entity "failed_jobs" as failed_jobs {
    * **id** : BIGINT <<PK>>
    --
    * uuid : VARCHAR <<UK>>
    * connection : TEXT
    * queue : TEXT
    * payload : LONGTEXT
    * exception : LONGTEXT
    * failed_at : TIMESTAMP
}

' ==========================================================================
' IGSN TABLES (Physical Sample Management)
' ==========================================================================

entity "igsn_csv_imports" as igsn_csv_imports {
    * **id** : UUID <<PK>>
    --
    * user_id : BIGINT UNSIGNED <<FK>> //cascade on user deletion//
    request_id : UUID <<nullable>> <<UK(user_id, request_id)>>
    * sha256 : CHAR(64)
    * filename : VARCHAR(255)
    * status : VARCHAR(12)
    * sequence : INT UNSIGNED = 0
    next_offset : INT UNSIGNED <<nullable>>
    * next_row : INT UNSIGNED = 2
    total : INT UNSIGNED <<nullable>>
    * created : INT UNSIGNED = 0
    * failed : INT UNSIGNED = 0
    error : JSON <<nullable>>
    created_at : TIMESTAMP <<nullable>>
    updated_at : TIMESTAMP <<nullable>>
    wfo_release_snapshot : JSON <<nullable>>
    * last_written_row : INT UNSIGNED = 0
    datacite_mapping_version : SMALLINT UNSIGNED <<nullable>> //legacy mapping when NULL//
}

entity "igsn_metadata" as igsn_metadata {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>> <<UK>> //1:1//
    parent_resource_id : BIGINT <<FK>> //hierarchy//
    sample_type : VARCHAR(100)
    material : VARCHAR(255)
    * is_private : BOOLEAN = false
    depth_min : DECIMAL(10,2)
    depth_max : DECIMAL(10,2)
    depth_scale : VARCHAR(100)
    sample_purpose : TEXT
    collection_method : VARCHAR(255)
    collection_method_description : TEXT
    collection_date_precision : VARCHAR(20)
    cruise_field_program : VARCHAR(255)
    platform_type : VARCHAR(100)
    platform_name : VARCHAR(100)
    platform_description : VARCHAR(255)
    current_archive : VARCHAR(255)
    current_archive_contact : VARCHAR(255)
    original_archive : VARCHAR(255)
    original_archive_contact : VARCHAR(255)
    sample_access : VARCHAR(50)
    operator : VARCHAR(255)
    coordinate_system : VARCHAR(50)
    user_code : VARCHAR(255)
    description_json : JSON
    collector : JSON <<nullable>>
    datacite_csv_metadata : JSON <<nullable>> //DataCite subjects from CSV//
    sample_image_source_url : VARCHAR(2048)
    sample_image_external_url : VARCHAR(2048)
    sample_image_storage_path : VARCHAR(2048)
    sample_image_mime_type : VARCHAR(100)
    sample_image_size : BIGINT <<unsigned>>
    * upload_status : VARCHAR(50) = 'pending'
    simulated_registered_at : TIMESTAMP <<nullable>>
    upload_error_message : TEXT
    csv_filename : VARCHAR(255)
    csv_row_number : INT
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "igsn_hierarchy_references" as igsn_hierarchy_references {
    * **source_resource_id** : BIGINT <<PK>> <<unsigned>>
    * **kind** : VARCHAR(16) <<PK>>
    * **target_key** : VARCHAR(255) <<PK>>
}
' igsn_hierarchy_references igsn_hierarchy_target_idx: index(kind, target_key, source_resource_id)

entity "igsn_listing_hierarchy" as igsn_listing_hierarchy {
    * **resource_id** : BIGINT <<PK>> <<unsigned>>
    --
    identifier_key : VARCHAR(255) <<nullable>> <<INDEX>>
    declared_parent_key : VARCHAR(255) <<nullable>> <<INDEX>>
    declared_parent_id : BIGINT <<unsigned>> <<nullable>> <<INDEX>>
    candidate_parent_id : BIGINT <<unsigned>> <<nullable>> //before cycle handling//
    parent_id : BIGINT <<unsigned>> <<nullable>> //displayed parent//
    * has_parent_declaration : BOOLEAN = false
    * parent_unavailable : BOOLEAN = false
    * indexed : BOOLEAN = false
    * dirty : BOOLEAN = true
    family_generation : UUID <<nullable>> //cache version for family roots//
}
' igsn_listing_hierarchy igsn_hierarchy_children_idx: index(parent_id, indexed, resource_id)
' igsn_listing_hierarchy igsn_hierarchy_dirty_idx: index(dirty, resource_id)

entity "igsn_operators" as igsn_operators {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * value : TEXT
    * normalized_value_hash : CHAR(64)
    * position : INT <<unsigned>> = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "igsn_methods" as igsn_methods {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    scheme : VARCHAR(255) <<nullable>>
    * value : TEXT
    * normalized_value_hash : CHAR(64)
    * position : INT <<unsigned>> = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "igsn_measurements" as igsn_measurements {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * type : VARCHAR(32)
    start_value : VARCHAR(255) <<nullable>>
    end_value : VARCHAR(255) <<nullable>>
    unit : VARCHAR(255) <<nullable>>
    end_unit : VARCHAR(255) <<nullable>>
    * normalized_value_hash : CHAR(64)
    * position : INT <<unsigned>> = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "igsn_metadata_values" as igsn_metadata_values {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * type : VARCHAR(64)
    * value : TEXT
    * normalized_value_hash : CHAR(64)
    * position : INT <<unsigned>> = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "igsn_classifications" as igsn_classifications {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * value : VARCHAR(255)
    classification_type : VARCHAR(20) <<nullable>> //indexed//
    * position : SMALLINT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "igsn_geological_ages" as igsn_geological_ages {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * value : VARCHAR(255)
    * position : SMALLINT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "igsn_geological_units" as igsn_geological_units {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * value : VARCHAR(255)
    * position : SMALLINT = 0
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

' ==========================================================================
' ASSISTANCE TABLES (Relation Discovery)
' ==========================================================================

entity "suggested_relations" as suggested_relations {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * identifier : VARCHAR(2183)
    identifier_hash : CHAR(64) <<GENERATED>> ' MySQL/MariaDB only
    * identifier_type_id : BIGINT <<FK>>
    * relation_type_id : BIGINT <<FK>>
    * source : VARCHAR(255)
    source_title : VARCHAR(255)
    source_type : VARCHAR(255)
    source_publisher : VARCHAR(255)
    source_publication_date : VARCHAR(255)
    * discovered_at : TIMESTAMP
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "dismissed_relations" as dismissed_relations {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * identifier : VARCHAR(2183)
    identifier_hash : CHAR(64) <<GENERATED>> ' MySQL/MariaDB only
    * relation_type_id : BIGINT <<FK>>
    dismissed_by : BIGINT <<FK>>
    reason : VARCHAR(255)
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "suggested_orcids" as suggested_orcids {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * person_id : BIGINT <<FK>>
    * suggested_orcid : VARCHAR(19)
    * similarity_score : DECIMAL(5,4)
    candidate_first_name : VARCHAR(255)
    candidate_last_name : VARCHAR(255)
    candidate_affiliations : JSON
    * source_context : VARCHAR(255)
    * discovered_at : TIMESTAMP
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "dismissed_orcids" as dismissed_orcids {
    * **id** : BIGINT <<PK>>
    --
    * person_id : BIGINT <<FK>>
    * orcid : VARCHAR(19)
    * dismissed_by : BIGINT <<FK>>
    reason : VARCHAR(255)
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "suggested_rors" as suggested_rors {
    * **id** : BIGINT <<PK>>
    --
    * resource_id : BIGINT <<FK>>
    * entity_type : VARCHAR
    * entity_id : BIGINT
    * entity_name : VARCHAR
    * suggested_ror_id : VARCHAR
    * suggested_name : VARCHAR
    * similarity_score : DECIMAL(5,4)
    ror_aliases : JSON
    existing_identifier : VARCHAR
    existing_identifier_type : VARCHAR
    * discovered_at : TIMESTAMP
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "dismissed_rors" as dismissed_rors {
    * **id** : BIGINT <<PK>>
    --
    * entity_type : VARCHAR
    * entity_id : BIGINT
    * ror_id : VARCHAR
    dismissed_by : BIGINT <<FK>>
    reason : VARCHAR(255)
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "resource_doi_publications" as resource_doi_publications {
    * **id** : BIGINT <<PK>>
    --
    * uuid : UUID <<UK>>
    * resource_id : BIGINT <<FK>> //cascade delete//
    active_resource_id : BIGINT UNSIGNED <<UK>> <<nullable>> //active publication marker; no FK//
    * operation : VARCHAR(32) = 'doi_publication'
    user_id : BIGINT <<FK>> <<nullable>> //null on user deletion//
    * test_mode : BOOLEAN
    * endpoint : VARCHAR(255)
    * repository : VARCHAR(255)
    * prefix : VARCHAR(64)
    doi : VARCHAR(255) <<nullable>>
    * target_url : TEXT
    * metadata_hash : VARCHAR(64)
    * payload : JSON
    previous_state : VARCHAR(32) <<nullable>>
    * status : VARCHAR(40) = 'prepared'
    * attempts : INT UNSIGNED = 0
    last_error : TEXT <<nullable>>
    last_error_code : VARCHAR(80) <<nullable>>
    completed_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP <<nullable>>
    updated_at : TIMESTAMP <<nullable>>
}
note right of resource_doi_publications
    INDEX(resource_id, test_mode, status)
    UNIQUE(active_resource_id): at most one active publication
    per resource across environments; terminal publications use NULL.
end note

entity "datacite_url_update_runs" as datacite_url_update_runs {
    * **id** : UUID <<PK>>
    --
    * scope : VARCHAR(20)
    * status : VARCHAR(30)
    active_marker : VARCHAR(20) <<UK>> <<nullable>>
    initiated_by_user_id : BIGINT <<FK>> <<nullable>>
    last_controlled_by_user_id : BIGINT <<FK>> <<nullable>>
    activity_actor : JSON <<nullable>> //initiator identity snapshot//
    * test_mode : BOOLEAN
    * datacite_endpoint : VARCHAR(500)
    * target_base_url : VARCHAR(500)
    datacite_context_fingerprint : VARCHAR(64) <<nullable>>
    * total : INT UNSIGNED
    * processed : INT UNSIGNED
    * updated : INT UNSIGNED
    * already_current : INT UNSIGNED
    * skipped : INT UNSIGNED
    * failed : INT UNSIGNED
    pause_reason : TEXT <<nullable>>
    last_error : TEXT <<nullable>>
    started_at : TIMESTAMP <<nullable>>
    paused_at : TIMESTAMP <<nullable>>
    cancelled_at : TIMESTAMP <<nullable>>
    completed_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "datacite_url_update_items" as datacite_url_update_items {
    * **id** : BIGINT <<PK>>
    --
    * run_id : UUID <<FK>>
    resource_id : BIGINT <<FK>> <<nullable>>
    * identifier : VARCHAR(255)
    * status : VARCHAR(50)
    before_url : VARCHAR(2048) <<nullable>>
    * target_url : VARCHAR(2048)
    datacite_state : VARCHAR(30) <<nullable>>
    * preflight_attempts : SMALLINT UNSIGNED
    * update_attempts : SMALLINT UNSIGNED
    last_http_status : SMALLINT UNSIGNED <<nullable>>
    error_message : TEXT <<nullable>>
    processed_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "igsn_landing_page_setup_runs" as igsn_landing_page_setup_runs {
    * **id** : UUID <<PK>>
    --
    user_id : BIGINT UNSIGNED <<FK>> <<nullable>> //set null on user deletion//
    * publish : BOOLEAN
    landing_page_template_id : BIGINT UNSIGNED <<nullable>> //explicit template ID snapshot//
    created_at : TIMESTAMP <<nullable>>
    updated_at : TIMESTAMP <<nullable>>
}
' igsn_lp_setup_user_created: index(user_id, created_at)

entity "igsn_landing_page_setup_items" as igsn_landing_page_setup_items {
    * **id** : BIGINT UNSIGNED <<PK>>
    --
    * run_id : UUID <<FK>> //cascade on run deletion//
    * resource_id : BIGINT UNSIGNED //resource ID snapshot, unique per run//
    * identifier : VARCHAR(255) //selected IGSN//
    * status : VARCHAR(10)
    error : VARCHAR(255) <<nullable>>
}
' igsn_lp_setup_resource: unique(run_id, resource_id)
' igsn_lp_setup_progress: index(run_id, status, id)

entity "igsn_registration_runs" as igsn_registration_runs {
    * **id** : UUID <<PK>>
    --
    initiated_by_user_id : BIGINT <<FK>> <<nullable>>
    last_controlled_by_user_id : BIGINT <<FK>> <<nullable>>
    activity_actor : JSON <<nullable>> //initiator identity snapshot//
    * status : VARCHAR(30)
    * test_mode : BOOLEAN
    * is_simulation : BOOLEAN = false
    * datacite_endpoint : VARCHAR(500)
    datacite_context_fingerprint : VARCHAR(64) <<nullable>>
    * total : INT UNSIGNED
    * processed : INT UNSIGNED
    * registered : INT UNSIGNED
    * updated : INT UNSIGNED
    * failed : INT UNSIGNED
    * cancelled : INT UNSIGNED
    pause_reason : TEXT <<nullable>>
    last_error : TEXT <<nullable>>
    started_at : TIMESTAMP <<nullable>>
    paused_at : TIMESTAMP <<nullable>>
    cancelled_at : TIMESTAMP <<nullable>>
    completed_at : TIMESTAMP <<nullable>>
    preview_confirmed_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity "igsn_registration_items" as igsn_registration_items {
    * **id** : BIGINT <<PK>>
    --
    * run_id : UUID <<FK>>
    resource_id : BIGINT <<FK>> <<nullable>>
    * identifier : VARCHAR(255)
    * status : VARCHAR(30)
    operation : VARCHAR(20) <<nullable>>
    approval_fingerprint : VARCHAR(64) <<nullable>>
    preview_payload : JSON <<nullable>>
    preview_confirmed_at : TIMESTAMP <<nullable>>
    * attempts : SMALLINT UNSIGNED
    last_http_status : SMALLINT UNSIGNED <<nullable>>
    error_message : TEXT <<nullable>>
    processed_at : TIMESTAMP <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

' ==========================================================================
' OAI-PMH TABLES (Harvesting Protocol)
' ==========================================================================

entity oai_pmh_deleted_records {
    * id : BIGINT <<PK>>
    --
    * oai_identifier : VARCHAR <<UNIQUE>>
    * doi : VARCHAR
    * datestamp : TIMESTAMP
    sets : JSON
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity oai_pmh_format_records {
    * id : BIGINT <<PK>>
    --
    * metadata_prefix : VARCHAR(32)
    * oai_identifier : VARCHAR(700)
    * doi : VARCHAR(600)
    resource_id : BIGINT UNSIGNED <<INDEX>>
    * status : VARCHAR(8)
    * first_available_at : TIMESTAMP
    * datestamp : TIMESTAMP <<INDEX>>
    * sets : JSON
    resource_type : VARCHAR
    * is_igsn : BOOLEAN = false
    * export_revision : INT UNSIGNED
    fingerprint : CHAR(64)
}
note right of oai_pmh_format_records
    UNIQUE oai_format_identity_unique (metadata_prefix, oai_identifier)
    INDEX oai_format_harvest_index (metadata_prefix, status, datestamp)
    status: active or deleted; sets/resource_type retain last eligible values.
    resource_id is nullable and deliberately has no FK or cascade.
    History survives Resource deletion; no created_at/updated_at columns.
end note

entity oai_pmh_harvests {
    * id : BIGINT <<PK>>
    --
    * item_count : BIGINT UNSIGNED
    * expires_at : TIMESTAMP <<INDEX>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity oai_pmh_harvest_items {
    * harvest_id : BIGINT <<PK>> <<FK>>
    * position : BIGINT UNSIGNED <<PK>>
    --
    * kind : VARCHAR(8)
    * identity_id : BIGINT UNSIGNED
}
' Composite primary key (harvest_id, position) supports indexed page ranges.
' Positions are zero-based; identity_id has no FK so resource deletion preserves the inventory.
' kind: resource, deleted, or format; format identifies oai_pmh_format_records.id.

entity oai_pmh_resumption_tokens {
    * id : BIGINT <<PK>>
    --
    * token : VARCHAR(64) <<UNIQUE>>
    * verb : VARCHAR
    metadata_prefix : VARCHAR
    set_spec : VARCHAR
    from_date : DATETIME //nullable, UTC//
    until_date : DATETIME //nullable, UTC//
    * cursor : BIGINT UNSIGNED
    * complete_list_size : BIGINT UNSIGNED
    harvest_id : BIGINT <<FK>> <<nullable>>
    harvest_position : INT UNSIGNED <<nullable>>
    * expires_at : TIMESTAMP
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity assistant_suggestions {
    * id : BIGINT <<PK>>
    --
    * assistant_id : VARCHAR(100)
    * resource_id : BIGINT <<FK>>
    * target_type : VARCHAR(100)
    * target_id : BIGINT UNSIGNED
    * suggested_value : VARCHAR(1000)
    * suggested_label : VARCHAR(1000)
    * suggested_value_hash : CHAR(64) <<generated>>
    similarity_score : DECIMAL(5,4) <<nullable>>
    metadata : JSON <<nullable>>
    * discovered_at : TIMESTAMP
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity assistant_dismissed {
    * id : BIGINT <<PK>>
    --
    * assistant_id : VARCHAR(100)
    * target_type : VARCHAR(100)
    * target_id : BIGINT UNSIGNED
    * dismissed_value : VARCHAR(1000)
    * dismissed_value_hash : CHAR(64) <<generated>>
    dismissed_by : BIGINT <<FK>> <<nullable>>
    reason : VARCHAR(255) <<nullable>>
    created_at : TIMESTAMP
    updated_at : TIMESTAMP
}

entity relation_type_correction_reviews {
    * id : BIGINT <<PK>>
    --
    resource_id : BIGINT <<FK>> <<nullable>> //ON DELETE SET NULL//
    related_identifier_id : BIGINT <<FK>> <<nullable>> //ON DELETE SET NULL//
    actor_id : BIGINT <<FK>> <<nullable>> //ON DELETE SET NULL//
    * suggestion_id : BIGINT UNSIGNED <<UK>> //snapshot ID, no FK//
    * decision : VARCHAR(16)
    reason : VARCHAR(255) <<nullable>>
    * context_fingerprint : CHAR(64)
    * review_fingerprint : CHAR(64)
    * snapshot : JSON
    * reviewed_at : TIMESTAMP
}

' ==========================================================================
' RELATIONSHIPS
' ==========================================================================

' Homepage news relationships
news }o--o| users : "created_by_user_id; ON DELETE SET NULL"
news }o--o| users : "updated_by_user_id; ON DELETE SET NULL"
news ||--o| homepage_news_state : "active_news_id; ON DELETE RESTRICT"

' Assistant module relationships
resources ||--o{ assistant_suggestions
users ||--o{ assistant_dismissed
resources |o--o{ relation_type_correction_reviews : "resource_id"
related_identifiers |o--o{ relation_type_correction_reviews : "related_identifier_id"
users |o--o{ relation_type_correction_reviews : "actor_id"

' Content metadata import evidence relationships
users |o--o{ content_metadata_import_rows : "upload evidence; cascade on user deletion"

' Guided tour relationships
users ||--o{ guided_tours : "created_by"
users ||--o{ user_guided_tour_assignments : "user_id"
users ||--o{ user_guided_tour_assignments : "assigned_by"
guided_tours ||--o{ user_guided_tour_assignments

' Database dump relationships
users ||--o{ database_dump_exports : "user_id"
users ||--o{ database_dump_downloads : "user_id"
users |o--o{ background_job_records : "initiated_by_user_id"
users |o--o{ background_job_records : "controlled_by_user_id"
database_dump_exports ||--o{ database_dump_downloads

' Explicit DOI publication relationships
resources ||--o{ resource_doi_publications : "resource_id; cascade delete"
users |o--o{ resource_doi_publications : "user_id; null on delete"

' DataCite landing-page URL migration relationships
users |o--o{ datacite_url_update_runs : "initiated_by_user_id"
users |o--o{ datacite_url_update_runs : "last_controlled_by_user_id"
datacite_url_update_runs ||--o{ datacite_url_update_items
resources |o--o{ datacite_url_update_items

' IGSN landing page setup relationships
users |o--o{ igsn_landing_page_setup_runs : "user_id"
igsn_landing_page_setup_runs ||--o{ igsn_landing_page_setup_items : "run_id"

' IGSN registration relationships
users |o--o{ igsn_registration_runs : "initiated_by_user_id"
users |o--o{ igsn_registration_runs : "last_controlled_by_user_id"
igsn_registration_runs ||--o{ igsn_registration_items
resources |o--o{ igsn_registration_items

' FAIR assessment run relationships
users |o--o{ assessment_runs : "initiated_by_user_id"
users |o--o{ assessment_runs : "last_controlled_by_user_id"
assessment_runs ||--o{ assessment_run_items
resources |o--o{ assessment_run_items

' Resource curation relationships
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

' Resource core relationships
resources ||--o| resource_datacite_sources : "retains DataCite source"
resources ||--o| resource_listing_projections
resources ||--o{ resource_party_name_terms
resources ||--o{ resource_contact_points
resources ||--o{ titles
resources ||--o{ resource_creators
resources ||--o{ resource_contributors
resources ||--o{ subjects
resources ||--o{ dates
resources ||--o{ descriptions
resources ||--o{ geo_locations
resources ||--o{ related_identifiers
resources ||--o{ related_items
resources ||--o{ funding_references
resources ||--o{ resource_rights
resources ||--o{ sizes
resources ||--o{ formats
resources ||--o| resource_assessments
resources ||--o| resource_assessment_refreshes
resources ||--o| landing_pages
resources ||--o{ resource_tombstone_transitions
users |o--o{ resource_tombstone_transitions : "user_id"
users |o--o{ landing_pages : "tombstoned_by_user_id"
resources ||--o{ alternate_identifiers
resources ||--o{ resource_instruments
resources }o--o| communities
communities ||--o{ community_name_aliases : "has names"
communities }o--o| landing_page_templates : "inherits resource template"
communities }o--o| landing_page_templates : "inherits IGSN template"

' Lookup table relationships
resources }o--o| resource_types
resources }o--o| publishers
resources }o--o| languages
resources }o--o| users : "created_by"
resources }o--o| users : "updated_by"

titles }o--|| title_types
dates }o--|| date_types
descriptions }o--|| description_types
resource_contributors ||--o{ rc_ct
rc_ct }o--|| contributor_types
related_identifiers }o--|| identifier_types
related_identifiers }o--|| relation_types
related_items }o--|| relation_types
related_items ||--o{ related_item_titles
related_items ||--o{ related_item_creators
related_items ||--o{ related_item_contributors
related_item_creators ||--o{ related_item_creator_affiliations
related_item_contributors ||--o{ related_item_contributor_affiliations
identifier_type_patterns }o--|| identifier_types
funding_references }o--o| funder_identifier_types

' Rights statements with optional catalog links
resource_rights }o--o| rights

' Polymorphic creator/contributor relationships
resource_creators }o--o| persons
resource_creators }o--o| institutions
resource_contributors }o--o| persons
resource_contributors }o--o| institutions

' Affiliations (polymorphic)
affiliations }o--o| resource_creators
affiliations }o--o| resource_contributors

' Contact messages
contact_messages }o--|| resources
contact_messages }o--o| resource_creators
contact_messages }o--o| resource_contributors

' License exclusions
right_resource_type_exclusions }o--|| rights
right_resource_type_exclusions }o--|| resource_types

' User self-reference
users }o--o| users : "deactivated_by"

' Landing page relationships
landing_pages }o--o| landing_page_domains
landing_pages }o--o| formats : "FTP format"
landing_pages }o--o| sizes : "FTP size"
landing_pages ||--o{ landing_page_files
landing_pages ||--o{ landing_page_links
landing_page_files }o--o| formats : "content format"
landing_page_files }o--o| sizes : "content size"
landing_page_links }o--o| formats : "content format"
landing_page_links }o--o| sizes : "content size"
landing_pages ||--o{ landing_page_daily_statistics
landing_pages ||--o{ usage_events : cascade delete
landing_pages ||--o{ usage_daily_metrics : cascade delete
landing_pages ||--o{ usage_monthly_metrics : cascade delete
usage_tracking_state }o--o| usage_list_versions : active classification
usage_events }o--|| usage_list_versions : classified with
usage_search_events }o--|| usage_list_versions : classified with
landing_pages }o--o| landing_page_templates
landing_page_templates }o--o| users
landing_page_template_date_type_exclusions }o--|| landing_page_templates
landing_page_template_date_type_exclusions }o--|| date_types
landing_page_template_relation_type_exclusions }o--|| landing_page_templates
landing_page_template_relation_type_exclusions }o--|| relation_types

' IGSN relationships
users ||--o{ igsn_csv_imports : "uploads"
igsn_metadata ||--|| resources
igsn_metadata }o--o| resources : "parent"
' The dotted index links are logical. Pending rows can outlive deleted resources until reconciliation.
resources |o..o{ igsn_hierarchy_references : "sample declaring a reference (source_resource_id)"
resources |o..o| igsn_listing_hierarchy : "indexed sample (resource_id)"
resources |o..o{ igsn_listing_hierarchy : "explicit parent (declared_parent_id)"
resources |o..o{ igsn_listing_hierarchy : "candidate parent (candidate_parent_id)"
resources |o..o{ igsn_listing_hierarchy : "displayed parent (parent_id)"
igsn_classifications }o--|| resources
igsn_geological_ages }o--|| resources
igsn_geological_units }o--|| resources
igsn_operators }o--|| resources
igsn_methods }o--|| resources
igsn_measurements }o--|| resources
igsn_metadata_values }o--|| resources

' OAI-PMH snapshot relationships
resources |o..o{ oai_pmh_format_records : "logical resource_id link; no FK; history survives deletion"
oai_pmh_harvests ||--o{ oai_pmh_harvest_items : "ordered identities; cascade on delete"
oai_pmh_harvests |o--o{ oai_pmh_resumption_tokens : "shared snapshot; cascade on delete"

' Suggested/Dismissed relations (Assistance feature)
suggested_relations }o--|| resources
suggested_relations }o--|| identifier_types
suggested_relations }o--|| relation_types
dismissed_relations }o--|| resources
dismissed_relations }o--|| relation_types
dismissed_relations }o--o| users

' Suggested/Dismissed ORCIDs (Assistance feature)
suggested_orcids }o--|| resources
suggested_orcids }o--|| persons
dismissed_orcids }o--|| persons
dismissed_orcids }o--o| users

' Suggested/Dismissed RORs (Assistance feature)
suggested_rors }o--|| resources
dismissed_rors }o--o| users

@enduml
```

## Homepage news constraints

- `news_publication_shape` (CHECK): regular news have no start or end and cannot be scheduled; temporary news require both dates with `ends_at > starts_at`. All rows require `is_scheduled IN (0, 1)` and `revision > 0`; an archived row cannot remain scheduled.
- `news_schedule_lookup` is a non-unique index on `(kind, is_scheduled, archived_at, starts_at, ends_at)`.
- `homepage_news_singleton` (CHECK) requires `id = 1 AND revision > 0`. Together with the primary key, this permits at most one selection row. The data migration initializes that row with a non-null reference to the original announcement.
- Both nullable user references use `ON DELETE SET NULL`. The required active-news reference uses `ON DELETE RESTRICT`; deleting the selected news is prohibited.
- The application enforces the selection of non-archived regular news and prevents overlapping scheduled intervals while holding the selection-row lock. These are application rules, not additional database constraints. Display intervals use an inclusive start and exclusive end.
