package app

import "odfr-ui/internal/odfr"

func (svc *Service) EvaluateODF(par *odfr.ParFile, odf *odfr.OdfFile, site int) (*odfr.ODFDistribution, error) {
	return odfr.EvaluateODF(par, odf, site)
}
