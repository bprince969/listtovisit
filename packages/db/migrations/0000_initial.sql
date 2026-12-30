CREATE TABLE `organizations` (
	`id` char(36) NOT NULL,
	`name` text NOT NULL,
	`slug` varchar(255) NOT NULL,
	`calling_window_start` varchar(255) NOT NULL DEFAULT '09:00',
	`calling_window_end` varchar(255) NOT NULL DEFAULT '21:00',
	`visit_window_start` varchar(255) NOT NULL DEFAULT '09:00',
	`visit_window_end` varchar(255) NOT NULL DEFAULT '19:00',
	`voice_price_paise_per_min` int NOT NULL DEFAULT 600,
	`closing_manager_name` text,
	`closing_manager_phone` text,
	`inbound_email_token` varchar(255) NOT NULL,
	`agent_persona_name` varchar(255) NOT NULL DEFAULT 'Priya',
	`auto_follow_ups` boolean NOT NULL DEFAULT false,
	`full_access` boolean NOT NULL DEFAULT false,
	`videos_made` int NOT NULL DEFAULT 0,
	`demo_mode` boolean NOT NULL DEFAULT true,
	`logo_url` longtext,
	`brand_color` varchar(255) NOT NULL DEFAULT '#111827',
	`agent_display_name` text,
	`agent_phone` text,
	`tagline` text,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `organizations_id` PRIMARY KEY(`id`),
	CONSTRAINT `organizations_slug_unique` UNIQUE(`slug`),
	CONSTRAINT `organizations_inbound_email_token_unique` UNIQUE(`inbound_email_token`)
);
--> statement-breakpoint
CREATE TABLE `magic_links` (
	`id` char(36) NOT NULL,
	`user_id` char(36) NOT NULL,
	`token_hash` varchar(255) NOT NULL,
	`expires_at` datetime(6) NOT NULL,
	`consumed_at` datetime(6),
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `magic_links_id` PRIMARY KEY(`id`),
	CONSTRAINT `magic_links_token_hash_unique` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `memberships` (
	`id` char(36) NOT NULL,
	`user_id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`role` enum('OWNER','ADMIN','CLOSING_MANAGER','VIEWER') NOT NULL DEFAULT 'VIEWER',
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `memberships_id` PRIMARY KEY(`id`),
	CONSTRAINT `memberships_user_org_unique` UNIQUE(`user_id`,`org_id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` char(36) NOT NULL,
	`email` varchar(320) NOT NULL,
	`name` text,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `listings` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`slug` varchar(255) NOT NULL,
	`project_name` text NOT NULL,
	`city` text NOT NULL,
	`locality` text NOT NULL,
	`configurations` json NOT NULL,
	`price_min_paise` bigint NOT NULL,
	`price_max_paise` bigint NOT NULL,
	`carpet_area_min_sqft` int,
	`carpet_area_max_sqft` int,
	`rera_number` text,
	`lat` double,
	`lng` double,
	`address` text NOT NULL,
	`brochure_url` longtext,
	`tour_url` longtext,
	`photo_urls` json NOT NULL,
	`highlights` json NOT NULL,
	`active` boolean NOT NULL DEFAULT true,
	`sold_at` datetime(6),
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `listings_id` PRIMARY KEY(`id`),
	CONSTRAINT `listings_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `meta_lead_forms` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`form_id` varchar(191) NOT NULL,
	`page_id` text NOT NULL,
	`listing_id` char(36) NOT NULL,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `meta_lead_forms_id` PRIMARY KEY(`id`),
	CONSTRAINT `meta_lead_forms_org_form_unique` UNIQUE(`org_id`,`form_id`)
);
--> statement-breakpoint
CREATE TABLE `meta_pages` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`page_id` varchar(255) NOT NULL,
	`encrypted_page_token` text NOT NULL,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `meta_pages_id` PRIMARY KEY(`id`),
	CONSTRAINT `meta_pages_page_id_unique` UNIQUE(`page_id`)
);
--> statement-breakpoint
CREATE TABLE `social_dm_prompts` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`platform` enum('FACEBOOK','INSTAGRAM') NOT NULL,
	`sender_id` varchar(191) NOT NULL,
	`last_prompted_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `social_dm_prompts_id` PRIMARY KEY(`id`),
	CONSTRAINT `social_dm_prompts_org_platform_sender_unique` UNIQUE(`org_id`,`platform`,`sender_id`)
);
--> statement-breakpoint
CREATE TABLE `dnd_numbers` (
	`org_id` char(36) NOT NULL,
	`phone` varchar(32) NOT NULL,
	`reason` text,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `dnd_numbers_pk` UNIQUE(`org_id`,`phone`)
);
--> statement-breakpoint
CREATE TABLE `lead_events` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`lead_id` char(36) NOT NULL,
	`type` text NOT NULL,
	`source` varchar(64) NOT NULL,
	`source_ref` varchar(512) NOT NULL,
	`payload` json NOT NULL,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `lead_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `lead_events_org_source_ref_unique` UNIQUE(`org_id`,`source`,`source_ref`)
);
--> statement-breakpoint
CREATE TABLE `leads` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`listing_id` char(36),
	`name` text,
	`phone` varchar(32) NOT NULL,
	`email` text,
	`source` enum('META_LEAD_AD','WHATSAPP','MICROSITE','PORTAL_99ACRES','PORTAL_MAGICBRICKS','PORTAL_HOUSING','PORTAL_OTHER','MANUAL') NOT NULL,
	`attribution` json NOT NULL,
	`status` enum('NEW','QUEUED','DIALING','IN_CALL','HOT_SITE_VISIT_BOOKED','WARM_FOLLOW_UP','COLD_BUDGET_MISMATCH','NOT_INTERESTED','UNREACHABLE','DO_NOT_CALL','INVALID_NUMBER') NOT NULL DEFAULT 'NEW',
	`qualification` json NOT NULL,
	`consent_at` datetime(6),
	`consent_text` text,
	`dial_attempts` int NOT NULL DEFAULT 0,
	`next_action_at` datetime(6),
	`follow_up_plan` text,
	`follow_up_step` int NOT NULL DEFAULT 0,
	`follow_up_at` datetime(6),
	`last_contacted_at` datetime(6),
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `leads_id` PRIMARY KEY(`id`),
	CONSTRAINT `leads_org_phone_unique` UNIQUE(`org_id`,`phone`)
);
--> statement-breakpoint
CREATE TABLE `listing_views` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`listing_id` char(36) NOT NULL,
	`visitor_id` char(36) NOT NULL,
	`lead_id` char(36),
	`source` text NOT NULL,
	`actions` json NOT NULL,
	`viewed_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`last_seen_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `listing_views_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `calls` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`lead_id` char(36) NOT NULL,
	`provider` varchar(255) NOT NULL DEFAULT 'sarvam',
	`provider_call_id` varchar(255),
	`status` enum('DIALING','IN_PROGRESS','COMPLETED','NO_ANSWER','FAILED') NOT NULL DEFAULT 'DIALING',
	`attempt` int NOT NULL,
	`to_phone` text NOT NULL,
	`hold_id` char(36),
	`dialed_at` datetime(6),
	`answered_at` datetime(6),
	`ended_at` datetime(6),
	`duration_seconds` int,
	`outcome` enum('SITE_VISIT_BOOKED','INTERESTED_FOLLOW_UP','CALLBACK_REQUESTED','BUDGET_MISMATCH','NOT_INTERESTED','ALREADY_BOUGHT','WRONG_NUMBER','DO_NOT_CALL','NO_CONVERSATION'),
	`outputs` json NOT NULL,
	`transcript` longtext,
	`recording_url` longtext,
	`charge_paise` int,
	`post_call_processed_at` datetime(6),
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `calls_id` PRIMARY KEY(`id`),
	CONSTRAINT `calls_provider_call_id_unique` UNIQUE(`provider_call_id`)
);
--> statement-breakpoint
CREATE TABLE `site_visits` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`lead_id` char(36) NOT NULL,
	`listing_id` char(36) NOT NULL,
	`call_id` char(36),
	`scheduled_at` datetime(6) NOT NULL,
	`status` enum('SCHEDULED','CONFIRMED','COMPLETED','NO_SHOW','CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
	`booked_via` varchar(255) NOT NULL DEFAULT 'AI_CALL',
	`notes` text,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `site_visits_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `whatsapp_accounts` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`waba_id` text NOT NULL,
	`phone_number_id` varchar(255) NOT NULL,
	`display_phone` text NOT NULL,
	`encrypted_access_token` text NOT NULL,
	`templates` json NOT NULL,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `whatsapp_accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `whatsapp_accounts_org_id_unique` UNIQUE(`org_id`),
	CONSTRAINT `whatsapp_accounts_phone_number_id_unique` UNIQUE(`phone_number_id`)
);
--> statement-breakpoint
CREATE TABLE `whatsapp_messages` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`lead_id` char(36) NOT NULL,
	`call_id` char(36),
	`listing_id` char(36),
	`to_phone` text NOT NULL,
	`wa_message_id` varchar(255),
	`kind` enum('PROPERTY_PACK','VISIT_CONFIRMATION','MANAGER_ALERT','BROCHURE_DOCUMENT','LOCATION_PIN','FOLLOW_UP','OTHER') NOT NULL,
	`template` text,
	`category` text,
	`status` enum('QUEUED','SENT','DELIVERED','READ','FAILED') NOT NULL DEFAULT 'QUEUED',
	`error` text,
	`charge_paise` int,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `whatsapp_messages_id` PRIMARY KEY(`id`),
	CONSTRAINT `whatsapp_messages_wa_message_id_unique` UNIQUE(`wa_message_id`)
);
--> statement-breakpoint
CREATE TABLE `ledger_entries` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`type` enum('TOPUP','CALL_CHARGE','WHATSAPP_CHARGE','ADJUSTMENT','REFUND','PLAN_MINUTES','PLAN_EXPIRY') NOT NULL,
	`amount_paise` bigint NOT NULL,
	`balance_after_paise` bigint NOT NULL,
	`ref` varchar(255) NOT NULL,
	`description` text,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `ledger_entries_id` PRIMARY KEY(`id`),
	CONSTRAINT `ledger_entries_type_ref_unique` UNIQUE(`type`,`ref`)
);
--> statement-breakpoint
CREATE TABLE `wallet_accounts` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`balance_paise` bigint NOT NULL DEFAULT 0,
	`included_paise` bigint NOT NULL DEFAULT 0,
	`held_paise` bigint NOT NULL DEFAULT 0,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `wallet_accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `wallet_accounts_org_id_unique` UNIQUE(`org_id`)
);
--> statement-breakpoint
CREATE TABLE `wallet_holds` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`amount_paise` bigint NOT NULL,
	`status` enum('ACTIVE','SETTLED','RELEASED') NOT NULL DEFAULT 'ACTIVE',
	`ref` varchar(255) NOT NULL,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`resolved_at` datetime(6),
	CONSTRAINT `wallet_holds_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `music_tracks` (
	`id` char(36) NOT NULL,
	`title` text NOT NULL,
	`mood_tag` text NOT NULL,
	`file_url` longtext NOT NULL,
	`allowed_channels` json NOT NULL,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `music_tracks_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `post_assets` (
	`id` char(36) NOT NULL,
	`post_id` char(36) NOT NULL,
	`kind` enum('SOURCE_PHOTO','PROCESSED_IMAGE','VIDEO') NOT NULL,
	`url` longtext NOT NULL,
	`aspect_ratio` text,
	`sort_order` int NOT NULL DEFAULT 0,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `post_assets_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `post_channels` (
	`id` char(36) NOT NULL,
	`post_id` char(36) NOT NULL,
	`channel` enum('INSTAGRAM','FACEBOOK','YOUTUBE') NOT NULL,
	`enabled` boolean NOT NULL DEFAULT false,
	`caption` text,
	`title` text,
	`status` enum('DISABLED','PENDING','PUBLISHING','PUBLISHED','FAILED') NOT NULL DEFAULT 'DISABLED',
	`external_post_id` text,
	`published_at` datetime(6),
	`error` text,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `post_channels_id` PRIMARY KEY(`id`),
	CONSTRAINT `post_channels_post_channel_unique` UNIQUE(`post_id`,`channel`)
);
--> statement-breakpoint
CREATE TABLE `post_customizations` (
	`id` char(36) NOT NULL,
	`post_id` char(36) NOT NULL,
	`data` json NOT NULL,
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `post_customizations_id` PRIMARY KEY(`id`),
	CONSTRAINT `post_customizations_post_id_unique` UNIQUE(`post_id`)
);
--> statement-breakpoint
CREATE TABLE `post_portal_exports` (
	`id` char(36) NOT NULL,
	`post_id` char(36) NOT NULL,
	`portal` enum('ACRES99','MAGICBRICKS','HOUSING') NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `post_portal_exports_id` PRIMARY KEY(`id`),
	CONSTRAINT `post_portal_exports_post_portal_unique` UNIQUE(`post_id`,`portal`)
);
--> statement-breakpoint
CREATE TABLE `posts` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`listing_id` char(36) NOT NULL,
	`template_id` text NOT NULL,
	`status` enum('DRAFT','GENERATING','READY','PUBLISHING','PUBLISHED','FAILED') NOT NULL DEFAULT 'DRAFT',
	`progress` int NOT NULL DEFAULT 0,
	`generate_images` boolean NOT NULL DEFAULT true,
	`generate_video` boolean NOT NULL DEFAULT false,
	`scheduled_at` datetime(6),
	`error` text,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `posts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `social_accounts` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`provider` enum('META_PAGE','INSTAGRAM','YOUTUBE') NOT NULL,
	`external_account_id` text NOT NULL,
	`display_name` text,
	`encrypted_access_token` text NOT NULL,
	`encrypted_refresh_token` text,
	`connected_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `social_accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `social_accounts_org_provider_unique` UNIQUE(`org_id`,`provider`)
);
--> statement-breakpoint
CREATE TABLE `calling_numbers` (
	`id` char(36) NOT NULL,
	`phone` varchar(255) NOT NULL,
	`connection_id` text,
	`org_id` char(36),
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `calling_numbers_id` PRIMARY KEY(`id`),
	CONSTRAINT `calling_numbers_phone_unique` UNIQUE(`phone`),
	CONSTRAINT `calling_numbers_org_id_unique` UNIQUE(`org_id`)
);
--> statement-breakpoint
CREATE TABLE `razorpay_plans` (
	`key` varchar(255) NOT NULL,
	`razorpay_id` text NOT NULL,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `razorpay_plans_key` PRIMARY KEY(`key`)
);
--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`razorpay_id` varchar(255) NOT NULL,
	`plan` text NOT NULL,
	`seats` int NOT NULL,
	`amount_paise` bigint NOT NULL,
	`minutes_per_month` int NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'created',
	`starts_at` datetime(6),
	`upfront_paise` bigint NOT NULL DEFAULT 0,
	`bonus_minutes` int NOT NULL DEFAULT 0,
	`current_end` datetime(6),
	`months_granted` int NOT NULL DEFAULT 0,
	`cancel_at_period_end` boolean NOT NULL DEFAULT false,
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	`updated_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `subscriptions_id` PRIMARY KEY(`id`),
	CONSTRAINT `subscriptions_razorpay_id_unique` UNIQUE(`razorpay_id`)
);
--> statement-breakpoint
CREATE TABLE `topup_orders` (
	`id` char(36) NOT NULL,
	`org_id` char(36) NOT NULL,
	`razorpay_id` varchar(255) NOT NULL,
	`minutes` int NOT NULL,
	`amount_paise` bigint NOT NULL,
	`paid_at` datetime(6),
	`created_at` datetime(6) NOT NULL DEFAULT (utc_timestamp(6)),
	CONSTRAINT `topup_orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `topup_orders_razorpay_id_unique` UNIQUE(`razorpay_id`)
);
--> statement-breakpoint
ALTER TABLE `magic_links` ADD CONSTRAINT `magic_links_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `memberships` ADD CONSTRAINT `memberships_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `memberships` ADD CONSTRAINT `memberships_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `listings` ADD CONSTRAINT `listings_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `meta_lead_forms` ADD CONSTRAINT `meta_lead_forms_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `meta_lead_forms` ADD CONSTRAINT `meta_lead_forms_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `meta_pages` ADD CONSTRAINT `meta_pages_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `social_dm_prompts` ADD CONSTRAINT `social_dm_prompts_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `dnd_numbers` ADD CONSTRAINT `dnd_numbers_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lead_events` ADD CONSTRAINT `lead_events_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lead_events` ADD CONSTRAINT `lead_events_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `listing_views` ADD CONSTRAINT `listing_views_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `listing_views` ADD CONSTRAINT `listing_views_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `listing_views` ADD CONSTRAINT `listing_views_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calls` ADD CONSTRAINT `calls_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calls` ADD CONSTRAINT `calls_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_visits` ADD CONSTRAINT `site_visits_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_visits` ADD CONSTRAINT `site_visits_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_visits` ADD CONSTRAINT `site_visits_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_visits` ADD CONSTRAINT `site_visits_call_id_calls_id_fk` FOREIGN KEY (`call_id`) REFERENCES `calls`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `whatsapp_accounts` ADD CONSTRAINT `whatsapp_accounts_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `whatsapp_messages` ADD CONSTRAINT `whatsapp_messages_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `whatsapp_messages` ADD CONSTRAINT `whatsapp_messages_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `whatsapp_messages` ADD CONSTRAINT `whatsapp_messages_call_id_calls_id_fk` FOREIGN KEY (`call_id`) REFERENCES `calls`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `whatsapp_messages` ADD CONSTRAINT `whatsapp_messages_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ledger_entries` ADD CONSTRAINT `ledger_entries_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wallet_accounts` ADD CONSTRAINT `wallet_accounts_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wallet_holds` ADD CONSTRAINT `wallet_holds_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `post_assets` ADD CONSTRAINT `post_assets_post_id_posts_id_fk` FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `post_channels` ADD CONSTRAINT `post_channels_post_id_posts_id_fk` FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `post_customizations` ADD CONSTRAINT `post_customizations_post_id_posts_id_fk` FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `post_portal_exports` ADD CONSTRAINT `post_portal_exports_post_id_posts_id_fk` FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `posts` ADD CONSTRAINT `posts_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `posts` ADD CONSTRAINT `posts_listing_id_listings_id_fk` FOREIGN KEY (`listing_id`) REFERENCES `listings`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `social_accounts` ADD CONSTRAINT `social_accounts_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calling_numbers` ADD CONSTRAINT `calling_numbers_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD CONSTRAINT `subscriptions_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `topup_orders` ADD CONSTRAINT `topup_orders_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `listing_views_org_listing_viewed_idx` ON `listing_views` (`org_id`,`listing_id`,`viewed_at`);--> statement-breakpoint
CREATE INDEX `listing_views_org_visitor_idx` ON `listing_views` (`org_id`,`visitor_id`);