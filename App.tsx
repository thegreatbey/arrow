import React, { useState, useRef, useEffect } from 'react'
import EmailForm from './components/EmailForm'
import { auth } from './config/firebaseConfig'
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged, sendPasswordResetEmail, sendEmailVerification } from 'firebase/auth'
import ErrorBoundary from './components/ErrorBoundary'
import { rateLimiter } from './utils/rateLimiter'
import { initResponsiveTesting } from './utils/responsiveTester'
import { Analytics } from '@vercel/analytics/react'
import PricingTable from './components/PricingTable'
import EmailHistory from './components/EmailHistory'
import { hasFeature, getUserTier } from './utils/usageLimits'
import { paymentService } from './utils/payments'

// Initialize responsive testing in development
if (process.env.NODE_ENV === 'development') {
  initResponsiveTesting()
}

const App: React.FC = () => {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(false)
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [authLoading, setAuthLoading] = useState(true)
  const [showContactMenu, setShowContactMenu] = useState(false)
  const [showTOS, setShowTOS] = useState(false)
  const [showPrivacy, setShowPrivacy] = useState(false)
  const [authError, setAuthError] = useState('')
  const [showResetPassword, setShowResetPassword] = useState(false)
  const [resetEmail, setResetEmail] = useState('')
  const [resetSent, setResetSent] = useState(false)
  const [rateLimitError, setRateLimitError] = useState('')

  // Existing account creation modal states
  const [showCreateAccountModal, setShowCreateAccountModal] = useState(false)
  const [modalEmail, setModalEmail] = useState('')
  const [modalPassword, setModalPassword] = useState('')
  const [isCreatingAccount, setIsCreatingAccount] = useState(false)
  const [verificationSent, setVerificationSent] = useState(false)

  // NEW: Email history modal state
  const [showEmailHistory, setShowEmailHistory] = useState(false)

  // Refs for existing modals
  const contactMenuRef = useRef<HTMLDivElement>(null)
  const tosModalRef = useRef<HTMLDivElement>(null)
  const privacyModalRef = useRef<HTMLDivElement>(null)
  const tosButtonRef = useRef<HTMLButtonElement>(null)
  const privacyButtonRef = useRef<HTMLButtonElement>(null)
  const resetModalRef = useRef<HTMLDivElement>(null)
  const createAccountModalRef = useRef<HTMLDivElement>(null)

  // NEW: Ref for email history modal
  const emailHistoryModalRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      // Handle contact menu outside clicks
      if (contactMenuRef.current && !contactMenuRef.current.contains(event.target as Node)) {
        setShowContactMenu(false);
      }

      // For TOS modal, only close if click is outside modal AND not on the button that opens it
      if (showTOS &&
        tosModalRef.current &&
        !tosModalRef.current.contains(event.target as Node) &&
        tosButtonRef.current &&
        !tosButtonRef.current.contains(event.target as Node)) {
        setShowTOS(false);
      }

      //for Privacy modal, only close if click is outside modal AND not on the button that opens it
      if (showPrivacy &&
        privacyModalRef.current &&
        !privacyModalRef.current.contains(event.target as Node) &&
        privacyButtonRef.current &&
        !privacyButtonRef.current.contains(event.target as Node)) {
        setShowPrivacy(false);
      }

      //handle create account modal outside clicks
      if (showCreateAccountModal &&
        createAccountModalRef.current &&
        !createAccountModalRef.current.contains(event.target as Node)) {
        setShowCreateAccountModal(false);
        resetCreateAccountModal();
      }

      //handle reset password modal outside clicks
      if (showResetPassword &&
        resetModalRef.current &&
        !resetModalRef.current.contains(event.target as Node)) {
        setShowResetPassword(false);
      }

      //new: handle email history modal outside clicks
      if (showEmailHistory &&
        emailHistoryModalRef.current &&
        !emailHistoryModalRef.current.contains(event.target as Node)) {
        setShowEmailHistory(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showTOS, showPrivacy, showCreateAccountModal, showEmailHistory, showResetPassword]); // Added dependencies

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) {
        setIsAuthenticated(true)
        setUsername(user.email || '')
      } else {
        setIsAuthenticated(false)
        setUsername('')
      }
      setAuthLoading(false) // Add this line
    })
  
    return () => unsubscribe()
  }, [])

  //helper function to reset modal state
  const resetCreateAccountModal = () => {
    setModalEmail('')
    setModalPassword('')
    setIsCreatingAccount(false)
    setVerificationSent(false)
    setAuthError('')
  }

  //new: check if user has email history feature
  const userTier = getUserTier(isAuthenticated ? 'free' : 'guest')
  const hasEmailHistoryFeature = hasFeature(userTier, 'emailHistory')

  //CONSOLE LOGS HERE for testing email history feature
  console.log('=== EMAIL HISTORY DEBUG ===')
  console.log('isAuthenticated:', isAuthenticated)
  console.log('userTier:', userTier)
  console.log('userTier.name:', userTier.name)
  console.log('userTier.limits.hasEmailHistory:', userTier.limits.hasEmailHistory)
  console.log('hasEmailHistoryFeature:', hasEmailHistoryFeature)
  console.log('showEmailHistory state:', showEmailHistory)
  console.log('==============================')

  //authentication functions
  const handleAuthentication = async (type: 'login' | 'create') => {
    try {
      const userId = username || 'anonymous'
      if (!rateLimiter.checkLimit(userId)) {
        const timeToReset = Math.ceil(rateLimiter.getTimeToReset(userId) / 1000)
        setRateLimitError(`Too many attempts. Please try again in ${timeToReset} seconds.`)
        return
      }

      setAuthError('')
      if (type === 'login') {
        await signInWithEmailAndPassword(auth, username, password)
        if (rememberMe) {
          localStorage.setItem('rememberedEmail', username)
        } else {
          localStorage.removeItem('rememberedEmail')
        }
      } else {
        handleShowCreateAccountModal()
      }
    } catch (error: any) {
      console.error(`Authentication error:`, error)
      setAuthError(error.message || 'Authentication failed')
    }
  }

  const handleShowCreateAccountModal = () => {
    const headerFieldsFilled = username.trim() !== '' && password.trim() !== ''

    if (headerFieldsFilled) {
      setModalEmail(username)
      setModalPassword(password)
    } else {
      setModalEmail('')
      setModalPassword('')
    }

    setShowCreateAccountModal(true)
    resetCreateAccountModal()
  }

  const handleCreateAccount = async () => {
    try {
      setAuthError('')
      setIsCreatingAccount(true)

      const userId = modalEmail || 'anonymous'
      if (!rateLimiter.checkLimit(userId)) {
        const timeToReset = Math.ceil(rateLimiter.getTimeToReset(userId) / 1000)
        setRateLimitError(`Too many attempts. Please try again in ${timeToReset} seconds.`)
        setIsCreatingAccount(false)
        return
      }

      const userCredential = await createUserWithEmailAndPassword(auth, modalEmail, modalPassword)
      await sendEmailVerification(userCredential.user)

      setUsername(modalEmail)
      setPassword(modalPassword)

      if (rememberMe) {
        localStorage.setItem('rememberedEmail', modalEmail)
      }

      setVerificationSent(true)
      setIsCreatingAccount(false)

    } catch (error: any) {
      console.error(`Account creation error:`, error)
      setAuthError(error.message || 'Account creation failed')
      setIsCreatingAccount(false)
    }
  }

  const handleResetPassword = async () => {
    try {
      setAuthError('')
      await sendPasswordResetEmail(auth, resetEmail)
      setResetSent(true)
    } catch (error: any) {
      console.error('Password reset error:', error)
      setAuthError(error.message || 'Failed to send reset email')
    }
  }

  useEffect(() => {
    const rememberedEmail = localStorage.getItem('rememberedEmail')
    if (rememberedEmail) {
      setUsername(rememberedEmail)
      setRememberMe(true)
    }
  }, [])

  const handleLogout = async () => {
    try {
      await signOut(auth)
      setPassword('')
      setRememberMe(false)
    } catch (error) {
      console.error('Logout error:', error)
    }
  }

  const handleContactEmail = (subject: string) => {
    const timestamp = new Date().getTime()
    const email = 'hi@mailbeam.app'
    const encodedSubject = encodeURIComponent(subject)
    const encodedBody = encodeURIComponent(`Timestamp: ${timestamp}`)

    window.location.href = `mailto:${email}?subject=${encodedSubject}&body=${encodedBody}`
    setShowContactMenu(false)
  }

  // payment handlers for LemonSqueezy integration this is part of stripe now
 // Replace both monthly/yearly handlers with this single function
const handleUpgrade = async (plan: 'starter' | 'pro' | 'business') => {
  try {
    //check if user is authenticated and get email
    const currentUser = auth.currentUser
    if (!currentUser?.email) {
      setAuthError('Please log in to upgrade your account')
      return
    }

    //call LemonSqueezy checkout (single URL for both monthly/yearly)
    await paymentService.initiateCheckout(plan, 'monthly', currentUser.email)

  } catch (error: any) {
    console.error('Upgrade failed:', error)
    setAuthError(error.message || 'Payment processing failed. Please try again.')
  }
}

  const getModalTitle = () => {
    const headerFieldsFilled = username.trim() !== '' && password.trim() !== ''
    return headerFieldsFilled
      ? "Re-enter your email and Password to confirm. Verify your email"
      : "Enter your email and Password. Verify your email."
  }
  //console logs for testing authentication loading
  console.log('=== AUTH LOADING DEBUG ===')
  console.log('authLoading:', authLoading)
  console.log('isAuthenticated:', isAuthenticated)
  console.log('About to check if authLoading...')
  console.log('==============================')
  //if authLoading is true, show loading spinner
  if (authLoading) {
    return (
      <ErrorBoundary>
        <Analytics />
        <div className="container">
          <div className="box">
            <div className="flex items-center justify-center min-h-screen">
              <div className="text-center">
                <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mb-4"></div>
                <p className="text-gray-600">Loading MailBeam...</p>
              </div>
            </div>
          </div>
        </div>
      </ErrorBoundary>
    )
  }
  //if authLoading is false, show app 
  return (
    <ErrorBoundary>
      <Analytics />
      <div className="container">
        <div className="box">
          <header className="header">
            <div style={{ display: 'inline-block', whiteSpace: 'nowrap' }}>
              <img
                src="/img_seeattached.png"
                alt="No See Attached"
                style={{
                  height: '30px',
                  width: '30px',
                  marginRight: '8px',
                  verticalAlign: 'middle',
                  display: 'inline-block'
                }}
              />
              <h1 className="app-title" style={{ display: 'inline-block', verticalAlign: 'middle' }}>MailBeam</h1>
            </div>
            {isAuthenticated ? (
              <div className="auth-container">
                <span style={{ color: '#10b981', fontWeight: '600', fontSize: '0.875rem' }}>
                  ✓ Logged in as {username}
                </span>
                <button
                  onClick={handleLogout}
                  className="btn btn-primary"
                >
                  Logout
                </button>
                <div className="relative" ref={contactMenuRef}>
                  <button
                    onClick={() => setShowContactMenu(!showContactMenu)}
                    className="btn btn-secondary"
                  >
                    Contact
                  </button>
                  {showContactMenu && (
                    <div className="contact-dropdown">
                      <button onClick={() => handleContactEmail('Feedback')} className="contact-option">
                        Feedback
                      </button>
                      <button onClick={() => handleContactEmail('Suggestion')} className="contact-option">
                        Suggestions
                      </button>
                      <button onClick={() => handleContactEmail('Say Hi')} className="contact-option">
                        Say Hi
                      </button>
                    </div>
                  )}
                </div>

                {/*email history button - only show for authenticated users with email history feature */}
                {hasEmailHistoryFeature && (
                  <button
                    onClick={() => setShowEmailHistory(true)}
                    className="btn btn-secondary"
                  >
                    📧 History
                  </button>
                )}
              </div>
            ) : (
              //if user is not authenticated, show login and create account form
              <div className="auth-container">
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Email"
                  className="input-field"
                />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="input-field"
                />
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="checkbox"
                  />
                  Remember me
                </label>
                <button
                  onClick={() => handleAuthentication('login')}
                  className="btn btn-primary"
                >
                  Login
                </button>
                <button
                  onClick={() => handleAuthentication('create')}
                  className="btn btn-secondary"
                >
                  Create Account
                </button>
                {authError && <div className="text-red-500 text-sm mt-1">{authError}</div>}
                {rateLimitError && <div className="text-red-500 text-sm mt-1">{rateLimitError}</div>}
                <button
                  onClick={() => setShowResetPassword(true)}
                  className="btn-link"
                  type="button"
                >
                  Forgot Password?
                </button>
                <div className="relative" ref={contactMenuRef}>
                  <button
                    onClick={() => setShowContactMenu(!showContactMenu)}
                    className="btn btn-secondary"
                  >
                    Contact
                  </button>
                  {showContactMenu && (
                    <div className="contact-dropdown">
                      <button onClick={() => handleContactEmail('Feedback')} className="contact-option">
                        Feedback
                      </button>
                      <button onClick={() => handleContactEmail('Suggestion')} className="contact-option">
                        Suggestions
                      </button>
                      <button onClick={() => handleContactEmail('Say Hi')} className="contact-option">
                        Say Hi
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </header>

          {/*pricing table - only show for authenticated users*/}
          <PricingTable
            userTier={isAuthenticated ? (userTier.name as any) : "guest"}
            onUpgrade={handleUpgrade}
            onSignUp={() => setShowCreateAccountModal(true)}
            isAuthPage={isAuthenticated}
          />

          <main>
            <EmailForm isAuthenticated={isAuthenticated} />
          </main>

          {/*email history modal - only show for authenticated users with email history feature*/}
          {showEmailHistory && (
            <div className="tos-modal-container email-history-modal">
              <div className="modal-wrapper">
                <div className="modal" ref={emailHistoryModalRef}>
                  <div className="modal-head">
                    <h3>📧 Your Email History</h3>
                    <button onClick={() => setShowEmailHistory(false)}>×</button>
                  </div>
                  <div className="modal-body">
                    <EmailHistory onClose={() => setShowEmailHistory(false)} />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Password Reset Modal */}
          {showResetPassword && (
            <div className="modal-overlay">
              <div className="modal" ref={resetModalRef}>
                <div className="modal-content">
                  <h2 className="text-xl mb-4">Reset Password</h2>
                  {resetSent ? (
                    <div className="text-green-600 mb-4">
                      Password reset email sent! Please check your inbox.
                    </div>
                  ) : (
                    <>
                      <input
                        type="email"
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        placeholder="Enter your email"
                        className="input-field w-full mb-4"
                      />
                      <button
                        onClick={handleResetPassword}
                        className="btn btn-primary w-full"
                      >
                        Send Reset Link
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => {
                      setShowResetPassword(false)
                      setResetEmail('')
                      setResetSent(false)
                    }}
                    className="btn btn-secondary mt-2 w-full"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/*create account modal - only show for authenticated users*/}
          {showCreateAccountModal && (
            <div className="modal-overlay">
              <div className="modal" ref={createAccountModalRef}>
                <div className="modal-content">
                  <h3 style={{ marginBottom: '16px', fontSize: '1.25rem', fontWeight: '600' }}>
                    {getModalTitle()}
                  </h3>

                  {!verificationSent ? ( //if verificationSent is false, show create account form
                    <>
                      <input
                        type="email"
                        value={modalEmail}
                        onChange={(e) => setModalEmail(e.target.value)}
                        placeholder="Email"
                        className="input-field"
                        style={{ width: '100%', marginBottom: '12px' }}
                      />

                      {/*password input - only show for authenticated users*/}
                      <input
                        type="password"
                        value={modalPassword}
                        onChange={(e) => setModalPassword(e.target.value)}
                        placeholder="Password"
                        className="input-field"
                        style={{ width: '100%', marginBottom: '16px' }}
                      />

                      {authError && ( //if authError is true, show error message
                        <div className="text-red-500 text-sm mb-4">{authError}</div>
                      )}

                      {/*cancel and create account buttons - only show for authenticated users*/}
                      <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                        <button
                          onClick={() => {
                            setShowCreateAccountModal(false)
                            resetCreateAccountModal()
                          }}
                          className="btn btn-secondary"
                          disabled={isCreatingAccount}
                        >
                          Cancel
                        </button>
                        <button
                          onClick={handleCreateAccount}
                          className="btn btn-primary"
                          disabled={isCreatingAccount || !modalEmail.trim() || !modalPassword.trim()}
                        >
                          {isCreatingAccount ? 'Creating...' : 'Create Account'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div style={{ textAlign: 'center', marginBottom: '16px' }}>
                        <div style={{ fontSize: '2rem', marginBottom: '8px' }}>📧</div>
                        <p style={{ color: '#10b981', fontWeight: '600', marginBottom: '8px' }}>
                          Verification Email Sent!
                        </p>
                        <p style={{ color: '#6b7280', fontSize: '0.875rem' }}>
                          Check your email and click the verification link to complete your account setup.
                        </p>
                      </div>

                      <button
                        onClick={() => {
                          setShowCreateAccountModal(false)
                          resetCreateAccountModal()
                        }}
                        className="btn btn-primary"
                        style={{ width: '100%' }}
                      >
                        Close
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/*footer - only show for authenticated users*/}
          <footer style={{ padding: '16px 24px', borderTop: '1px solid #e5e7eb', textAlign: 'center' }}>
            <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', alignItems: 'center', maxWidth: '600px', margin: '0 auto' }}>
              <div style={{ position: 'relative' }}>
                <button
                  ref={tosButtonRef}
                  onClick={() => {
                    if (showTOS) {
                      setShowTOS(false);
                    } else {
                      setShowTOS(true);
                      setShowPrivacy(false);
                    }
                  }}
                  className={showTOS ? 'active' : ''}
                >
                  Terms of Service
                </button>
                {showTOS && (
                  <div className="tos-modal-container">
                    <div className="modal-wrapper">
                      <div className="modal" ref={tosModalRef}>
                        <div className="modal-head">
                          <h3>Terms of Service</h3>
                          <button onClick={() => setShowTOS(false)}>×</button>
                        </div>
                        <div className="modal-body">
                          <div className="modal-section">
                            <p className="modal-subtitle">Disclaimer</p>
                            <p>This app generates email content using AI. Use at your own discretion.</p>
                          </div>
                          <div className="modal-section">
                            <p className="modal-subtitle">Content</p>
                            <p>We do not guarantee the accuracy of responses and are not responsible for any decisions based on them.</p>
                          </div>
                          <div className="modal-section">
                            <p className="modal-subtitle">No Liability</p>
                            <p>We are not responsible for any outcomes, decisions, or actions taken based on the app's responses.</p>
                          </div>
                          <div className="modal-section">
                            <p className="modal-subtitle">Acceptable Use</p>
                            <p>You agree not to use this app for illegal, harmful, or unethical purposes. Abuse may result in access restrictions.</p>
                          </div>
                          <div className="modal-section">
                            <p className="modal-subtitle">Changes</p>
                            <p>These terms may be updated at any time. Continued use implies acceptance of changes.</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div style={{ position: 'relative' }}>
                <button
                  ref={privacyButtonRef}
                  onClick={() => {
                    if (showPrivacy) {
                      setShowPrivacy(false);
                    } else {
                      setShowPrivacy(true);
                      setShowTOS(false);
                    }
                  }}
                  className={showPrivacy ? 'active' : ''}
                >
                  Privacy Policy
                </button>
                {showPrivacy && (
                  <div className="privacy-modal-container">
                    <div className="modal-wrapper">
                      <div className="modal" ref={privacyModalRef}>
                        <div className="modal-head">
                          <h3>Privacy Policy</h3>
                          <button onClick={() => setShowPrivacy(false)}>×</button>
                        </div>
                        <div className="modal-body">
                          <div className="modal-section">
                            <p className="modal-subtitle">What We Collect</p>
                            <p>We may collect basic usage data, such as queries or interactions, to improve app functionality. However, we do not collect nor store personal information.</p>
                          </div>
                          <div className="modal-section">
                            <p className="modal-subtitle">Third-Party Services</p>
                            <p>Our app may interact with external APIs, but we do not share identifiable user data.</p>
                          </div>
                          <div className="modal-section">
                            <p className="modal-subtitle">How We Use Your Data</p>
                            <p>Any collected data is used solely for app improvements and analytics. Again, we do not sell, rent, or trade your information with third parties.</p>
                          </div>
                          <div className="modal-section">
                            <p className="modal-subtitle">Cookies & Local Storage</p>
                            <p>We may use cookies or local storage for app functionality, but not for tracking purposes.</p>
                          </div>
                          <div className="modal-section">
                            <p className="modal-subtitle">Your Choices</p>
                            <p>You can stop using the app at any time. Use at your own discretion.</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="copyright">© MAILBEAM.APP [BETA by <img
                src="/bluetiethick_red_vividc.png"
                alt="Chignon LLC"
                style={{
                  height: '15px',
                  width: '15px',
                  //marginRight: '8px',
                  verticalAlign: 'baseline',
                  display: 'inline-block',
                  position: 'relative',
                  top: '1px'

                }}
              />Chignon LLC] 2025-</div>
            </div>
          </footer>
        </div>
      </div>
    </ErrorBoundary>
  )
}

export default App