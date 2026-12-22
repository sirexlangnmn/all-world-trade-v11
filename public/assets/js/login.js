const formLogin = $('#formLogin');
formLogin.on('submit', loginSubmitHandler);

function loginSubmitHandler(e) {
    e.preventDefault();

    $.ajax({
        url: '/api/post/login-process',
        type: 'POST',
        data: formLogin.serialize(),
        success: function (res) {
            if (res.message === 'found') {
                // window.location.replace('/profile');
                window.location.replace('/selection');
            } else if (res.message !== 'found') {
                Swal.fire('Error', res.message, 'error');
            } else {
                Swal.fire('Error', 'Please check your email address and password', 'error');
            }
        },
        error: function (xhr) {
            if (xhr && xhr.status === 429) {
                Swal.fire('Too many attempts', 'Please try again later.', 'warning');
                return;
            }

            if (xhr && xhr.status === 400) {
                const message = xhr.responseJSON && xhr.responseJSON.message;
                const text = Array.isArray(message)
                    ? message.map((item) => item.msg || item).join(' ')
                    : message;

                Swal.fire({
                    title: 'Error',
                    text: text || 'Please check your input.',
                    icon: 'error',
                });
                return;
            }

            Swal.fire('Error', 'Please check your email address and password', 'error');
        },
    });
}

function comparePassword(plainPassword, hashedPassword) {
    $.ajax({
        url: '/api/post/compare-password',
        method: 'POST',
        contentType: 'application/json',
        data: JSON.stringify({
            plainPassword: plainPassword,
            hashedPassword: hashedPassword,
        }),
        success: function (res) {
            if (res === true) {
                window.location.replace('/profile');
            }
            if (res === false) {
                Swal.fire('Error', 'Please check your email address and password', 'error');
            }
        },
    });
}

function lookingForSmallScaleCompany() {
    // location.replace(host + '/registration-for-small-scale-company');
    location.replace(host + '/registration');
}

function showPassword(elementID) {
    let inputPassword = getId(elementID);
    let passEyeId1 = getId('passEyeId1');
    let passEyeId2 = getId('passEyeId2');

    if (inputPassword.type === 'password') {
        inputPassword.type = 'text';
        passEyeId1.style.display = 'block';
        passEyeId2.style.display = 'none';
    } else {
        inputPassword.type = 'password';
        passEyeId1.style.display = 'none';
        passEyeId2.style.display = 'block';
    }
}

// Get the password input element
const emailAddressInput = document.getElementById('loginEmailAddress');
const passwordInput = document.getElementById('loginPassword');

// Listen for autofill event on the input field
emailAddressInput.addEventListener('animationstart', function (event) {
    console.log('animationstart');
    if (event.animationName === 'autofill') {
        const icon = document.querySelector('#passEyeId1');
        if (icon) {
            icon.style.color = 'black';
        }
    }
});
// Listen for autofill event on the input field
passwordInput.addEventListener('animationstart', function (event) {
    console.log('animationstart');
    if (event.animationName === 'autofill') {
        const icon = document.querySelector('#passEyeId1');
        if (icon) {
            icon.style.color = 'black';
        }
    }
});

// function asd(event){
//     // If the animation name is "autofill", change the color of the icon to black
//   if (event.animationName === "autofill") {
//     const icon = document.querySelector("#passEyeId1");
//     if (icon) {
//       icon.style.color = "black";
//     }
//   }
// }
