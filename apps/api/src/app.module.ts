import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { globalGuardProviders } from './global-guards';
import { BullModule } from '@nestjs/bull';
import { ScheduleModule } from '@nestjs/schedule';

import { DatabaseModule } from './database/database.module';
import { AuthorizationModule } from './common/authorization/authorization.module';
import { AuthModule } from './modules/auth/auth.module';
import { TenancyModule } from './modules/tenancy/tenancy.module';
import { PlatformCompaniesModule } from './modules/platform-companies/platform-companies.module';
import { FutureUpdatesModule } from './modules/future-updates/future-updates.module';
import { WebsiteModule } from './modules/website/website.module';
import { OwnerProfileModule } from './modules/owner-profile/owner-profile.module';
import { UsersModule } from './modules/users/users.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { BuildingsModule } from './modules/buildings/buildings.module';
import { CapturesModule } from './modules/captures/captures.module';
import { IssuesModule } from './modules/issues/issues.module';
import { RfisModule } from './modules/rfis/rfis.module';
import { QaqcModule } from './modules/qaqc/qaqc.module';
import { SubmittalsModule } from './modules/submittals/submittals.module';
import { TransmittalsModule } from './modules/transmittals/transmittals.module';
import { QaInspectionsModule } from './modules/qa-inspections/qa-inspections.module';
import { SnaggingModule } from './modules/snagging/snagging.module';
import { AiClientModule } from './modules/ai-platform/ai-service-client/ai-client.module';
import { MujaxModule } from './modules/mujax/mujax.module';
import { AiModule } from './modules/ai/ai.module';
import { AiConnectionsModule } from './modules/ai-connections/ai-connections.module';
import { ReportsModule } from './modules/reports/reports.module';
import { ProgressReportsModule } from './modules/progress-reports/progress-reports.module';
import { BimModule } from './modules/bim/bim.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { DrawingsModule } from './modules/drawings/drawings.module';
import { SiteDrawingsModule } from './modules/site-drawings/site-drawings.module';
import { ProjectContractorsModule } from './modules/project-contractors/project-contractors.module';
import { GisPrepModule } from './modules/gis-prep/gis-prep.module';
import { CadAgentsModule } from './modules/cad-agents/cad-agents.module';
import { EngineeringLibraryModule } from './modules/engineering-library/engineering-library.module';
import { PrivateVaultModule } from './modules/private-vault/private-vault.module';
import { ShareModule } from './modules/share/share.module';
import { ConvertModule } from './modules/convert/convert.module';
import { QrLinksModule } from './modules/qr-links/qr-links.module';
import { MeetingsModule } from './modules/meetings/meetings.module';
import { PlatformOwnerModule } from './common/platform-owner/platform-owner.module';
import { OwnerAlertsModule } from './common/alerts/owner-alerts.module';
import { RealityModule } from './modules/reality/reality.module';
import { TimelineModule } from './modules/timeline/timeline.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { ChatModule } from './modules/chat/chat.module';
import { StorageModule } from './modules/storage/storage.module';
import { EmailModule } from './modules/email/email.module';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.module';
import { AuditModule } from './modules/audit/audit.module';
import { WorkspaceModule } from './modules/workspace/workspace.module';
import { RequestsModule } from './modules/requests/requests.module';
import { SubscriptionModule } from './modules/subscription/subscription.module';
import { WorkforceModule } from './modules/workforce/workforce.module';
import { RiskModule } from './modules/risk/risk.module';
import { NexusModule } from './modules/nexus/nexus.module';
import { AmnexModule } from './modules/amnex/amnex.module';
import { FormaModule } from './modules/forma/forma.module';
import { HealthModule } from './modules/health/health.module';
import { TelemetryModule } from './modules/telemetry/telemetry.module';
import { ContactModule } from './modules/contact/contact.module';
import { ApiKeysModule } from './modules/api-keys/api-keys.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { PublicApiModule } from './modules/public-api/public-api.module';
import { OutlookModule } from './modules/email-sending/outlook/outlook.module';
import { GmailModule } from './modules/email-sending/gmail/gmail.module';
import { EmailComposerModule } from './modules/email-sending/email-composer.module';

import { APP_INTERCEPTOR, APP_FILTER } from '@nestjs/core';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';

import appConfig from './config/app.config';
import databaseConfig from './config/database.config';
import jwtConfig from './config/jwt.config';
import storageConfig from './config/storage.config';
import redisConfig from './config/redis.config';
import googleCalendarConfig from './config/google-calendar.config';
import aiConfig from './config/ai.config';
import emailConfig from './config/email.config';
import whatsappConfig from './config/whatsapp.config';
import microsoftGraphConfig from './config/microsoft-graph.config';
import mailConfig from './config/mail.config';
import { MailModule } from './modules/mail-centre/mail.module';
import openinboxConfig from './config/openinbox.config';
import { MailIntakeModule } from './modules/mail-intake/mail-intake.module';
import gmailConfig from './config/google-gmail.config';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, databaseConfig, jwtConfig, storageConfig, redisConfig, googleCalendarConfig, aiConfig, emailConfig, whatsappConfig, microsoftGraphConfig, gmailConfig, mailConfig, openinboxConfig],
      envFilePath: ['.env.local', '.env'],
    }),
    // A single named throttler on purpose. @nestjs/throttler v5 enforces
    // EVERY named throttler on EVERY route (a @Throttle() override only
    // changes that throttler's limit, it doesn't opt a route in), so a
    // second 10/min 'auth' bucket here silently capped every API route at
    // 10 req/min per IP. Stricter routes (auth, public signup, AI) instead
    // override this one bucket with @Throttle({ default: {...} }).
    ThrottlerModule.forRoot([
      { name: 'default', ttl: 60_000, limit: 100 },
    ]),
    // Registered here rather than in IssuesModule, matching how Bull/Throttler's
    // own forRoot() calls live at the app root rather than in whichever
    // feature module happens to use them first; ticket 2b's
    // IssueWarningService (apps/api/src/modules/issues/issue-warning.service.ts)
    // is the first @Cron() consumer, but ScheduleModule itself is a
    // cross-cutting root concern like the other forRoot() modules above it.
    ScheduleModule.forRoot(),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        redis: {
          host: config.get('redis.host'),
          port: config.get('redis.port'),
          password: config.get('redis.password'),
        },
      }),
    }),
    DatabaseModule,
    AuthorizationModule,
    StorageModule,
    EmailModule,
    WhatsAppModule,
    AuditModule,
    WorkspaceModule,
    RequestsModule,
    HealthModule,
    TelemetryModule,
    ContactModule,
    TenancyModule,
    PlatformCompaniesModule,
    FutureUpdatesModule,
    WebsiteModule,
    OwnerProfileModule,
    AuthModule,
    UsersModule,
    ProjectsModule,
    BuildingsModule,
    CapturesModule,
    IssuesModule,
    RfisModule,
    QaqcModule,
    SubmittalsModule,
    TransmittalsModule,
    QaInspectionsModule,
    SnaggingModule,
    AiClientModule,
    AiModule,
    MujaxModule,
    AiConnectionsModule,
    ReportsModule,
    ProgressReportsModule,
    BimModule,
    DocumentsModule,
    DrawingsModule,
    SiteDrawingsModule,
    ProjectContractorsModule,
    GisPrepModule,
    CadAgentsModule,
    PlatformOwnerModule,
    OwnerAlertsModule,
    EngineeringLibraryModule,
    PrivateVaultModule,
    ShareModule,
    ConvertModule,
    QrLinksModule,
    MeetingsModule,
    RealityModule, TimelineModule,
    NotificationsModule,
    MessagingModule,
    ChatModule,
    SubscriptionModule,
    WorkforceModule,
    OutlookModule,
    MailModule,
    MailIntakeModule,
    GmailModule,
    EmailComposerModule,
    RiskModule,
    NexusModule,
    AmnexModule,
    FormaModule,
    ApiKeysModule,
    WebhooksModule,
    PublicApiModule,
  ],
  providers: [
    // Order matters and lives in global-guards.ts.
    ...globalGuardProviders(),
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule {}