import { SquaresFour } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import paths from "@/utils/paths";
import FeatureLink from "./FeatureLink";

export default function AppsLink({ iconOnly = false }) {
  const { t } = useTranslation();
  return (
    <FeatureLink
      to={paths.apps()}
      label={t("workbench_nav.apps")}
      icon={SquaresFour}
      iconOnly={iconOnly}
      iconClassName="text-teal-400 light:text-teal-700"
    />
  );
}
