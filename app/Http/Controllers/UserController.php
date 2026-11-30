<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Enums\UserRole;
use App\Http\Requests\AssignGuidedToursRequest;
use App\Http\Requests\DeactivateUserRequest;
use App\Http\Requests\ReactivateUserRequest;
use App\Http\Requests\ResetUserPasswordRequest;
use App\Http\Requests\StoreUserRequest;
use App\Http\Requests\UpdateUserRoleRequest;
use App\Mail\WelcomeNewUser;
use App\Models\GuidedTour;
use App\Models\User;
use App\Models\UserGuidedTourAssignment;
use App\Services\Curation\CurationOverviewService;
use App\Services\GuidedTours\GuidedTourAssignmentService;
use Illuminate\Foundation\Auth\Access\AuthorizesRequests;
use Illuminate\Http\RedirectResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\Mailer\Exception\TransportExceptionInterface;

class UserController extends Controller
{
    use AuthorizesRequests;

    /**
     * Display a listing of users.
     */
    public function index(GuidedTourAssignmentService $guidedTourAssignmentService, CurationOverviewService $curationOverviewService): Response
    {
        $this->authorize('viewAny', User::class);

        $guidedTourAssignmentService->syncCatalogTours();
        $openLeads = $curationOverviewService->countsAvailable()
            ? DB::table('resource_curation_states as curation')
                ->join('resource_listing_projections as listing', 'listing.resource_id', '=', 'curation.resource_id')
                ->where('listing.curation_open', true)->whereNotNull('curation.lead_curator_id')
                ->groupBy('curation.lead_curator_id')->selectRaw('curation.lead_curator_id, COUNT(*) as total')->pluck('total', 'lead_curator_id')
            : collect();

        $users = User::query()
            ->with(['deactivatedBy:id,name', 'guidedTourAssignments.guidedTour:id,key,version,name'])
            ->orderBy('id')
            ->get()
            ->map(function (User $user) use ($openLeads) {
                return [
                    'id' => $user->id,
                    'name' => $user->name,
                    'email' => $user->email,
                    'role' => $user->role->value,
                    'role_label' => $user->role->label(),
                    'open_curation_leads' => (int) ($openLeads[$user->id] ?? 0),
                    'is_active' => $user->is_active,
                    'deactivated_at' => $user->deactivated_at !== null ? $user->deactivated_at->toISOString() : null,
                    'deactivated_by' => $user->deactivatedBy ? [
                        'id' => $user->deactivatedBy->id,
                        'name' => $user->deactivatedBy->name,
                    ] : null,
                    'created_at' => $user->created_at->toISOString(),
                    'last_seen_at' => $user->last_seen_at?->toISOString(),
                    'is_online' => $user->isOnline(),
                    'guided_tour_assignments' => $user->guidedTourAssignments
                        ->map(fn (UserGuidedTourAssignment $assignment) => [
                            'guided_tour_id' => $assignment->guided_tour_id,
                            'status' => $assignment->status,
                            'assignment_source' => $assignment->assignment_source,
                            'assigned_at' => $assignment->assigned_at?->toISOString(),
                            'completed_at' => $assignment->completed_at?->toISOString(),
                            'key' => $assignment->guidedTour?->key,
                            'version' => $assignment->guidedTour?->version,
                        ])
                        ->values()
                        ->all(),
                ];
            });

        $availableGuidedTours = GuidedTour::query()
            ->where('is_active', true)
            ->orderBy('name')
            ->orderBy('version')
            ->get()
            ->map(fn (GuidedTour $tour) => [
                'id' => $tour->id,
                'key' => $tour->key,
                'version' => $tour->version,
                'name' => $tour->name,
                'description' => $tour->description,
                'start_route' => $tour->start_route,
                'target_roles' => $tour->target_roles,
            ])
            ->values()
            ->all();

        /** @var User $authUser */
        $authUser = auth()->user();

        return Inertia::render('Users/Index', [
            'users' => $users,
            'available_roles' => collect(UserRole::cases())->map(fn (UserRole $role) => [
                'value' => $role->value,
                'label' => $role->label(),
            ])->toArray(),
            'can_promote_to_group_leader' => $authUser->role->canPromoteToGroupLeader(),
            'can_create_users' => Gate::allows('manage-users'),
            'available_guided_tours' => $availableGuidedTours,
        ]);
    }

    /**
     * Store a newly created user.
     * Creates user with Beginner role and sends welcome email with password setup link.
     */
    public function store(StoreUserRequest $request): RedirectResponse
    {
        // Authorization is handled by StoreUserRequest::authorize()

        // Create user with intentionally unusable random password.
        // Users must set their password via the welcome link sent to their email.
        $user = User::create([
            'name' => $request->validated()['name'],
            'email' => $request->validated()['email'],
            'password' => Str::random(32),
            'role' => UserRole::BEGINNER,
            'is_active' => true,
        ]);

        // Send welcome email with signed URL for password setup.
        // This prevents mail server configuration issues from causing 500 errors.
        try {
            Mail::to($user->email)->send(new WelcomeNewUser($user));

            return redirect()->back()->with('success', "User '{$user->name}' has been created. A welcome email has been sent to {$user->email}.");
        } catch (TransportExceptionInterface $e) {
            // Mail server connection failed (SMTP unreachable, timeout, etc.)
            Log::error('Failed to send welcome email for new user - mail transport error', [
                'user_id' => $user->id,
                'email' => $user->email,
                'error' => $e->getMessage(),
            ]);

            return redirect()->back()->with('warning', "User '{$user->name}' has been created, but the welcome email could not be sent (mail server error). Please use the resend option.");
        } catch (\Exception $e) {
            // Other unexpected exceptions (configuration errors, etc.)
            Log::error('Failed to send welcome email for new user - unexpected error', [
                'user_id' => $user->id,
                'email' => $user->email,
                'error' => $e->getMessage(),
                'exception_class' => get_class($e),
            ]);

            return redirect()->back()->with('warning', "User '{$user->name}' has been created, but the welcome email could not be sent. Please use the resend option.");
        }
    }

    /**
     * Update the role of the specified user.
     */
    public function updateRole(UpdateUserRoleRequest $request, User $user): RedirectResponse
    {
        $newRole = UserRole::from($request->validated()['role']);

        $user->update([
            'role' => $newRole,
        ]);

        return redirect()->back()->with('success', "User role updated to {$newRole->label()}.");
    }

    /**
     * Deactivate the specified user.
     */
    public function deactivate(DeactivateUserRequest $request, User $user): RedirectResponse
    {
        /** @var User $authUser */
        $authUser = $request->user();

        $user->revokeSessions([
            'is_active' => false,
            'deactivated_at' => now(),
            'deactivated_by' => $authUser->id,
        ]);

        return redirect()->back()->with('success', 'User has been deactivated.');
    }

    /**
     * Reactivate the specified user.
     */
    public function reactivate(ReactivateUserRequest $request, User $user): RedirectResponse
    {
        $user->revokeSessions([
            'is_active' => true,
            'deactivated_at' => null,
            'deactivated_by' => null,
        ]);

        return redirect()->back()->with('success', 'User has been reactivated.');
    }

    /**
     * Send a password reset link to the specified user.
     */
    public function resetPassword(ResetUserPasswordRequest $request, User $user): RedirectResponse
    {
        try {
            $status = Password::sendResetLink([
                'email' => $user->email,
            ]);

            if ($status === Password::RESET_LINK_SENT) {
                return redirect()->back()->with('success', 'Password reset link has been sent to the user.');
            }

            // Password facade returned an error status (e.g., throttled)
            return redirect()->back()->with('error', 'Failed to send password reset link. Please try again later.');
        } catch (TransportExceptionInterface $e) {
            // Mail server connection failed (SMTP unreachable, timeout, etc.)
            Log::error('Failed to send password reset email - mail transport error', [
                'user_id' => $user->id,
                'email' => $user->email,
                'error' => $e->getMessage(),
            ]);

            return redirect()->back()->with('error', 'Could not send password reset email (mail server error). Please check mail configuration.');
        } catch (\Exception $e) {
            // Other unexpected exceptions (configuration errors, etc.)
            Log::error('Failed to send password reset email - unexpected error', [
                'user_id' => $user->id,
                'email' => $user->email,
                'error' => $e->getMessage(),
                'exception_class' => get_class($e),
            ]);

            return redirect()->back()->with('error', 'Could not send password reset email. Please try again later.');
        }
    }

    /**
     * Assign one or more guided tours to a user for replay on their next login.
     */
    public function assignGuidedTours(AssignGuidedToursRequest $request, User $user, GuidedTourAssignmentService $guidedTourAssignmentService): RedirectResponse
    {
        $this->authorize('assignGuidedTours', $user);

        /** @var User $authUser */
        $authUser = $request->user();

        /** @var array{tour_ids: array<int, int>} $validated */
        $validated = $request->validated();

        $assignedCount = $guidedTourAssignmentService->assignToursToUser($user, $validated['tour_ids'], $authUser);

        $tourLabel = $assignedCount === 1 ? 'tour has' : 'tours have';

        return redirect()->back()->with('success', "{$assignedCount} guided {$tourLabel} been assigned to {$user->name}.");
    }
}
