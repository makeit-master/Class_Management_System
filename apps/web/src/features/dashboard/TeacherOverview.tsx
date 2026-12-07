import { BadgeCheck, BookOpen, GraduationCap, Mail } from "lucide-react";
import { useLocale } from "../../lib/i18n";

export type TeacherProfile = {
  fullName: string;
  email: string;
  isActive: boolean;
  employeeCode: string | null;
  subject: string | null;
};

export default function TeacherOverview({
  profile,
  onOpenProfile,
}: {
  profile: TeacherProfile;
  onOpenProfile: () => void;
}) {
  const { t } = useLocale();
  return (
    <section
      className="card teacher-overview"
      aria-label={t("Teacher information")}
    >
      <div className="teacher-overview-identity">
        <div className="teacher-overview-icon">
          <GraduationCap aria-hidden="true" size={28} />
        </div>
        <div>
          <span>{t("Teacher information")}</span>
          <h2>{profile.fullName}</h2>
          <p>
            {t("Employee code")}: {profile.employeeCode ?? t("Not assigned")}
          </p>
        </div>
      </div>
      <dl className="teacher-overview-details">
        <div>
          <dt>
            <BadgeCheck aria-hidden="true" size={16} /> {t("Status")}
          </dt>
          <dd>
            <span className="workspace-status" data-active={profile.isActive}>
              {t(profile.isActive ? "Activated" : "Deactivated")}
            </span>
          </dd>
        </div>
        <div>
          <dt>
            <BookOpen aria-hidden="true" size={16} /> {t("Subject")}
          </dt>
          <dd>{profile.subject ?? t("Not assigned")}</dd>
        </div>
        <div>
          <dt>
            <Mail aria-hidden="true" size={16} /> {t("Email address")}
          </dt>
          <dd>{profile.email}</dd>
        </div>
      </dl>
      <button
        className="button teacher-overview-link"
        onClick={onOpenProfile}
        type="button"
      >
        {t("View profile")}
      </button>
    </section>
  );
}
