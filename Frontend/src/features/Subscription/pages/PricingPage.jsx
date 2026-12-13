import React from 'react';
import { PricingCards } from '../components/PricingCards';
import { InvoicesTable } from '../components/InvoicesTable';
import { useSubscription } from '../hooks/useSubscription';
import { useAuth } from '../../Auth/hooks/useAuth';
import PageLoading from '../../Shared/components/PageLoading';
import '../style/pricing.scss';

export const PricingPage = () => {
  const { subscriptionData, loading, fetchSubscription } = useSubscription();
  const { usage: authUsage, fetchUsage } = useAuth();

  if (loading && !subscriptionData) {
    return <PageLoading message="Loading subscription plans..." />;
  }

  const usage = subscriptionData?.usage || {};
  const currentPlan = (subscriptionData?.plan || authUsage?.userPlan || 'free').toLowerCase();
  const planDetails = subscriptionData?.planDetails || {};

  // Use live usage synced identically with Topbar (/api/subscriptions/me + /api/auth/usage)
  const genLimit = usage.interviewsLimit ?? authUsage?.fullGenerations?.limit ?? 5;
  const genUsed = usage.interviewsUsed ?? authUsage?.fullGenerations?.used ?? 0;

  const aiTotalLimit = usage.aiCreditsLimit !== undefined
    ? (usage.aiCreditsLimit + (usage.aiBonusCredits || 0))
    : (authUsage?.aiAssistant?.limit ?? 10);
  const aiUsed = usage.aiCreditsUsed ?? authUsage?.aiAssistant?.used ?? 0;
  const aiRemaining = usage.aiCreditsRemaining ?? Math.max(0, aiTotalLimit - aiUsed);

  const handlePlanChanged = () => {
    fetchSubscription();
    if (fetchUsage) fetchUsage();
  };

  return (
    <div className="pricing-page-container">
      {/* Page Header */}
      <div className="pricing-header">
        <div className="pricing-badge">
          <span>✨ Simple & Transparent Pricing</span>
        </div>
        <h1>Elevate Your Interview Performance</h1>
        <p>
          Practice with AI interviewers tailored to top tech stacks, generate ATS-optimized resumes, and receive actionable scoring.
        </p>

        {/* Pricing Cards with Toggle */}
        <PricingCards onUpgradeSuccess={handlePlanChanged} />
      </div>

      {/* Current Active Plan & Usage Banner */}
      <div className="current-usage-banner">
        <div className="usage-meta">
          <div className={`plan-chip chip-${currentPlan}`}>
            {currentPlan} plan
          </div>
          <div className="usage-text">
            <h4>Your Active Plan: {planDetails.name || currentPlan.toUpperCase()}</h4>
            <p>
              {currentPlan !== 'free' && subscriptionData?.subscription?.currentPeriodEnd
                ? `Renews on ${new Date(subscriptionData.subscription.currentPeriodEnd).toLocaleDateString('en-IN')}`
                : 'Free tier · Monthly reset'}
            </p>
          </div>
        </div>

        <div className="usage-stats-group">
          <div className="stat-item">
            <div className="stat-label">Generations Used (Monthly)</div>
            <div className="stat-val">
              {genUsed} / {genLimit}
            </div>
          </div>
          <div className="stat-item">
            <div className="stat-label">AI Credits Left (Daily)</div>
            <div className="stat-val" style={{ color: 'var(--accent)' }}>
              {aiRemaining} / {aiTotalLimit}
            </div>
          </div>
        </div>
      </div>

      {/* Invoice History */}
      <InvoicesTable />
    </div>
  );
};

export default PricingPage;
