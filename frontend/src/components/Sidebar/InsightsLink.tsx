import { Lightbulb } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import paths from "@/utils/paths";
import FeatureLink from "./FeatureLink";

export default function InsightsLink({ iconOnly = false }) {
  const { t } = useTranslation();
  return (
    <FeatureLink
      to={paths.insights()}
      label={t("workbench_nav.insights")}
      icon={Lightbulb}
      iconOnly={iconOnly}
      iconClassName="text-cyan-400 light:text-cyan-700"
    />
  );
}
